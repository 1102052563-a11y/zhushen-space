//! 正文、Agent、后台对话、媒体与辅助服务分开排队。所有名额随任务释放，包括取消和断流。
use serde::Deserialize;
use std::time::Duration;
use tokio::{
    sync::{Mutex, Semaphore, SemaphorePermit},
    time::{sleep_until, Instant},
};

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Kind {
    Narrative,
    Agent,
    Background,
    #[default]
    Auxiliary,
}

pub(super) struct Scheduler {
    narrative: Semaphore,
    agent: Semaphore,
    background: Semaphore,
    auxiliary: Semaphore,
    last_background: Mutex<Option<Instant>>,
}

impl Default for Scheduler {
    fn default() -> Self {
        Self {
            narrative: Semaphore::new(2),
            agent: Semaphore::new(2),
            // 演化任务的用户并发上限在构建请求体前生效。这里再限制实际 HTTP 连接。
            background: Semaphore::new(32),
            auxiliary: Semaphore::new(4),
            last_background: Mutex::new(None),
        }
    }
}

impl Scheduler {
    pub(super) async fn acquire(&self, kind: Kind, gap_ms: u32) -> SemaphorePermit<'_> {
        let lane = match kind {
            Kind::Narrative => &self.narrative,
            Kind::Agent => &self.agent,
            Kind::Background => &self.background,
            Kind::Auxiliary => &self.auxiliary,
        };
        let permit = lane
            .acquire()
            .await
            .expect("scheduler lanes are never closed");
        if kind == Kind::Background {
            // Tokio 互斥锁按等待顺序唤醒。等待超时或被取消时，后续任务会重算期限。
            let mut last = self.last_background.lock().await;
            if let Some(start) = *last {
                let deadline = start + Duration::from_millis(gap_ms as u64);
                if deadline > Instant::now() {
                    sleep_until(deadline).await;
                }
            }
            *last = Some(Instant::now());
        }
        permit
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::timeout;

    #[tokio::test]
    async fn queued_work_does_not_block_the_story_or_leak_permits() {
        let scheduler = Scheduler::default();
        let mut occupied = Vec::new();
        for _ in 0..4 {
            occupied.push(scheduler.acquire(Kind::Auxiliary, 0).await);
        }
        assert!(timeout(
            Duration::from_millis(10),
            scheduler.acquire(Kind::Auxiliary, 0)
        )
        .await
        .is_err());
        let _story = timeout(
            Duration::from_secs(1),
            scheduler.acquire(Kind::Narrative, 0),
        )
        .await
        .unwrap();
        let _agent = timeout(Duration::from_secs(1), scheduler.acquire(Kind::Agent, 0))
            .await
            .unwrap();
        drop(occupied);
        assert_eq!(scheduler.auxiliary.available_permits(), 4);
    }

    #[tokio::test]
    async fn simultaneous_attempts_recompute_gap_and_cancel_waiters() {
        let scheduler = Scheduler::default();
        let _first = scheduler.acquire(Kind::Background, 0).await;
        assert!(timeout(
            Duration::from_millis(5),
            scheduler.acquire(Kind::Background, 60_000)
        )
        .await
        .is_err());
        let start = Instant::now();
        let acquire = || async {
            let _permit = scheduler.acquire(Kind::Background, 25).await;
            Instant::now()
        };
        let times = tokio::join!(acquire(), acquire(), acquire());
        let mut ordered = [times.0, times.1, times.2];
        ordered.sort();
        assert!(ordered[2] - start >= Duration::from_millis(45));
        for pair in ordered.windows(2) {
            assert!(pair[1] - pair[0] >= Duration::from_millis(23));
        }
        assert_eq!(scheduler.background.available_permits(), 31);
    }
}
