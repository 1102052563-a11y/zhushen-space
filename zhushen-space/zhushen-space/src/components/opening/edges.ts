// The video itself keeps a uniform scale. For wider screens only, sample the
// extreme left and right scenery behind it. A single decode also supplies the
// ambient colours behind the portrait controls. Never process a subject or UI.
export function extendEdges(canvas: HTMLCanvasElement, image: HTMLImageElement, movie: HTMLVideoElement) {
  const stage = image.parentElement!;
  const root = stage.parentElement!;
  const events = new AbortController();
  const options = { signal: events.signal };
  let frame = 0;
  let needed = false;
  let horizontal = false;
  let context: CanvasRenderingContext2D | null = null;
  let sample: CanvasRenderingContext2D | null = null;

  function paint() {
    if (!needed || document.hidden) return;
    const ready = movie.readyState >= 2 && !movie.seeking && !movie.error;
    if (!ready && movie.dataset.ready && !movie.error) return;
    const sw = ready ? movie.videoWidth : image.naturalWidth;
    const sh = ready ? movie.videoHeight : image.naturalHeight;
    if (!sw || !sh) return;
    const source = ready ? movie : image;
    context ??= canvas.getContext('2d', { alpha: false });
    if (!context) return;
    const w = canvas.width;
    const h = canvas.height;
    if (horizontal) {
      if (!sample) {
        const copy = document.createElement('canvas');
        copy.width = 640;
        copy.height = 360;
        sample = copy.getContext('2d', { alpha: false });
        if (!sample) return;
      }
      const picture = sample.canvas;
      sample.drawImage(source, 0, 0, 640, 360);
      const width = h * 16 / 9;
      const side = (w - width) / 2;
      context.drawImage(picture, side, 0, width, h);
      // The outer eighth of each side meets the HD plane at its natural
      // scale. The rest of the gutter is filled progressively towards the edge.
      let x = 0;
      for (let i = 0; i < 16; ++i) {
        const u = (i + 1) / 16;
        const end = Math.round(width / 8 * u + side * (1 - (1 - u) ** 2.5));
        context.drawImage(picture, i * 5, 0, 5, 360, x, 0, end - x, h);
        context.drawImage(picture, 635 - i * 5, 0, 5, 360, w - end, 0, end - x, h);
        x = end;
      }
    } else {
      // Use only sky and ground. No reflected heads, feet or second silhouette.
      context.drawImage(source, 0, 0, sw, sh * .08, 0, 0, w, h / 2);
      context.drawImage(source, 0, sh * .965, sw, sh * .035, 0, h / 2, w, h / 2);
    }
  }

  function tick() {
    frame = 0;
    if (!needed || document.hidden) return;
    paint();
    if (!movie.paused && typeof movie.requestVideoFrameCallback === 'function') {
      frame = movie.requestVideoFrameCallback(tick);
    }
  }
  function sync() {
    if (frame) movie.cancelVideoFrameCallback(frame);
    frame = 0;
    if (needed) tick();
  }
  function layout() {
    const w = root.clientWidth;
    const h = root.clientHeight;
    horizontal = stage.offsetWidth < w - 1 && stage.offsetHeight >= h - 1;
    needed = horizontal || stage.offsetHeight < h - 1;
    canvas.hidden = !needed;
    // The farthest tip is at x=.755 after the subtle push-in. Reserve the
    // same space for every shot so the controls cannot jump between scenes.
    const space = w / 2 - .465 * h - Math.max(.0325 * w, 18);
    const button = w <= 1000 || h <= 600 ? 38 : Math.min(57, Math.max(42, .0305 * w));
    root.dataset.controls = space >= 6 * button + 5 ? 'row' : space >= 114 || h < 340 ? 'grid' : 'rail';
    if (needed) {
      const scale = Math.min(.7, 420 / h, 1440 / w);
      canvas.width = horizontal ? Math.round(w * scale) : 192;
      canvas.height = horizontal ? Math.round(h * scale) : 108;
    }
    sync();
  }

  const size = new ResizeObserver(layout);
  size.observe(root);
  size.observe(stage);
  for (const type of ['loadeddata', 'playing', 'pause', 'emptied', 'seeked', 'error']) {
    movie.addEventListener(type, sync, options);
  }
  if (typeof movie.requestVideoFrameCallback !== 'function') movie.addEventListener('timeupdate', paint, options);
  image.addEventListener('load', sync, options);
  document.addEventListener('visibilitychange', sync, options);
  layout();
  return () => {
    events.abort();
    size.disconnect();
    if (frame) movie.cancelVideoFrameCallback(frame);
  };
}
