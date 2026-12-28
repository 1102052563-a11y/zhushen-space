import type { WeatherKind } from './weatherFx';

// 与 <weatherfx> 共享同一个绘制接口。每段可单独复制到演化输出，不需要资源或外部样式。
export const WEATHER_STYLES: Record<Exclude<WeatherKind, 'none'>, string> = {
  halo: [
    '.wfx-ai{background:radial-gradient(circle at 78% 40%,#fffdec 0 9px,#ffdb83 11px,#ffe39544 20px,transparent 35px,#ffd88899 36px,transparent 38px),radial-gradient(ellipse 34% 180% at 78% 80%,#ffc670,#b47245aa 48%,transparent),linear-gradient(#154463,#68929b 64%,#ffce8d)}',
    '.wfx-ai>span:nth-child(1){background:repeating-conic-gradient(from 5deg at 78% 40%,#fff2b738 0,transparent 3deg 15deg);animation:light 5s ease-in-out infinite alternate}',
    '.wfx-ai>span:nth-child(3){background:#172e3b;clip-path:polygon(0 30%,9% 68%,16% 57%,24% 86%,41% 67%,58% 84%,66% 74%,75% 96%,85% 83%,93% 54%,100% 78%,100% 100%,0 100%)}',
    '@keyframes light{to{opacity:.15;transform:skewX(8deg)}}',
  ].join(''),
  cloud: [
    '.wfx-ai{background:linear-gradient(#2c3b6c,#b6809b 66%,#ffbea4)}',
    '.wfx-ai>span{inset:0 -5%;background:radial-gradient(ellipse 20% 56% at 18% 74%,#51527b 43%,transparent),radial-gradient(ellipse 28% 60% at 83% 42%,#ffd4b8 6%,#edacaa88 53%,transparent),radial-gradient(ellipse 40% 40% at 58% 68%,#765e83 25%,transparent);animation:drift 12s ease-in-out infinite alternate}',
    '.wfx-ai>span:nth-child(2){transform:scaleX(-1);top:34%;opacity:.82;animation-delay:-7s}',
    '.wfx-ai>span:nth-child(3){background:radial-gradient(ellipse at 80% 134%,#212f58 35%,transparent 39%),radial-gradient(ellipse at 15% 107%,#28315b 30%,transparent 37%);animation-duration:21s}',
    '@keyframes drift{from{translate:-4% 0}to{translate:4% -6%}}',
  ].join(''),
  shower: [
    '.wfx-ai{background:radial-gradient(ellipse at 75% 130%,#7ccecf,#265575 43%,#0b1d32)}',
    '.wfx-ai>span{background:radial-gradient(ellipse .9px 11px at 7px 15px,#d3efffcb,transparent),radial-gradient(ellipse .7px 9px at 19px 28px,#96d8ffce,transparent),radial-gradient(ellipse 1px 13px at 32px 18px,#c5efff99,transparent);background-size:41px 42px;inset:0 -5%;transform:skewX(-21deg);animation:fall .32s linear infinite}',
    '.wfx-ai>span:nth-child(2){opacity:.62;animation-duration:.53s;transform:translate(9px,-7px) skewX(-21deg) scale(1.35);animation-delay:-.28s}',
    '.wfx-ai>span:nth-child(3){background:radial-gradient(ellipse 9px 1px,#d0f3ff85,transparent) 0 0/31px 8px;inset:86% 0 0;animation:none}',
    '@keyframes fall{to{background-position:0 42px}}',
  ].join(''),
  tempest: [
    '.wfx-ai{background:radial-gradient(ellipse at 74% -40%,#d2a9ff,#584183 31%,#161831 68%),#121127}',
    '.wfx-ai>span:nth-child(1){background:radial-gradient(ellipse 17% 120% at 76% 30%,#c495ffae,transparent);animation:arc 6s infinite}',
    '.wfx-ai>span:nth-child(2){inset:0 17% 0 70%;background:white;clip-path:polygon(55% 0,38% 33%,46% 32%,34% 51%,19% 56%,0 87%,20% 58%,33% 55%,22% 100%,39% 54%,64% 48%,77% 66%,100% 74%,77% 64%,64% 45%,40% 51%,51% 28%,42% 29%,59% 0);animation:arc 6s infinite}',
    '.wfx-ai>span:nth-child(3){background:radial-gradient(ellipse at 75% 124%,#84499a55,transparent 66%),linear-gradient(173deg,transparent 81%,#100928cc 82%)}',
    '@keyframes arc{0%,20%,100%{opacity:.47}8%{opacity:1}48%{opacity:.64}55%{opacity:.95}70%{opacity:.52}}',
  ].join(''),
  frost: [
    '.wfx-ai{background:linear-gradient(155deg,#22304c,#517c9d 43%,#b3dcee 82%,#658cae)}',
    '.wfx-ai>span{background:radial-gradient(circle at 13px 7px,#fff 1px,transparent 2px),radial-gradient(circle at 40px 29px,#e1faff 2px,transparent 3px),radial-gradient(circle at 21px 47px,white .8px,transparent 1.3px);background-size:67px 59px;animation:ice 3.6s linear infinite}',
    '.wfx-ai>span:nth-child(2){opacity:.63;background-size:47px 41px;animation:ice2 5s linear infinite}',
    '.wfx-ai>span:nth-child(3){opacity:.68;filter:blur(1px);animation-delay:-1s;transform:scale(1.6) rotate(8deg)}',
    '@keyframes ice{to{background-position:-67px 59px}}',
    '@keyframes ice2{to{background-position:-47px 41px}}',
  ].join(''),
  mist: [
    '.wfx-ai{background:linear-gradient(#344b51,#9ec0b8 64%,#c6d7c6)}',
    '.wfx-ai>span:nth-child(1){background:#153038ad;clip-path:polygon(0 70%,8% 37%,18% 70%,23% 6%,25% 27%,26% 33%,28% 17%,29% 24%,30% 21%,35% 70%,43% 59%,63% 90%,71% 35%,73% 43%,75% 21%,76% 31%,80% 4%,82% 19%,83% 17%,86% 68%,94% 24%,100% 56%,100% 100%,0 100%)}',
    '.wfx-ai>span:nth-child(2),.wfx-ai>span:nth-child(3){inset:0 -20%;background:radial-gradient(ellipse at 26% 63%,#d8efe8ca,transparent 36%),radial-gradient(ellipse at 68% 85%,#e7f7efd9,transparent 40%);animation:haze 9s ease-in-out alternate infinite}',
    '.wfx-ai>span:nth-child(3){animation-delay:-7s;opacity:.6}',
    '@keyframes haze{to{transform:translate(14%,-12%)}}',
  ].join(''),
  sand: [
    '.wfx-ai{background:radial-gradient(circle at 80% 32%,#ffe789 8px,#ffad474d 15px,transparent 50px),linear-gradient(167deg,#4d2420,#b05227 45%,#ffb950 86%,#823314)}',
    '.wfx-ai>span:nth-child(1){background:radial-gradient(ellipse 49% 90% at 97% 135%,#682b1d 97%,#f19d3d 98%,transparent),radial-gradient(ellipse 74% 66% at 20% 119%,#8f421e 97%,#ffb651 98%,transparent)}',
    '.wfx-ai>span:nth-child(2),.wfx-ai>span:nth-child(3){background:radial-gradient(ellipse 10px 1px,#ffd88bcc,transparent) 0 0/83px 19px;transform:skewY(-4deg);animation:dust .42s linear infinite}',
    '.wfx-ai>span:nth-child(3){opacity:.5;animation-duration:.71s;transform:skewY(2deg)}',
    '@keyframes dust{to{background-position:83px 0}}',
  ].join(''),
  blood: [
    '.wfx-ai{background:radial-gradient(circle at 77% 52%,#ffb69e 0,#fc553c 16px,#ae1225 17px,#ee5240 18px,#61051c88 20px,transparent 41px),radial-gradient(ellipse at 78% 72%,#ba0e26,#420517 52%,#100b19)}',
    '.wfx-ai>span{background:radial-gradient(ellipse 1px 13px at 6px 17px,#ff433dcb,transparent),radial-gradient(ellipse 1.3px 7px at 23px 32px,#ff878185,transparent);background-size:41px 46px;transform:skewX(-8deg);animation:bleed .84s linear infinite}',
    '.wfx-ai>span:nth-child(2){animation-delay:-.42s;opacity:.56;transform:translateX(11px) skewX(-8deg) scale(1.48)}',
    '.wfx-ai>span:nth-child(3){background:linear-gradient(transparent 72%,#19010b);animation:none;transform:none}',
    '@keyframes bleed{to{background-position:0 46px}}',
  ].join(''),
  meteor: [
    '.wfx-ai{background:radial-gradient(circle,#fff 0.6px,transparent 1px) 2px 3px/47px 29px,radial-gradient(circle,#90c8ffbb .9px,transparent 1.4px) 8px 12px/73px 37px,radial-gradient(ellipse at 80% 125%,#775ea5,#233269 41%,#070b25)}',
    '.wfx-ai>span{inset:6% auto auto 87%;width:130px;height:2px;background:linear-gradient(90deg,white,#74d5ff99,transparent);filter:drop-shadow(0 0 3px #71adff);animation:star 4s linear -.58s infinite}',
    '.wfx-ai>span:nth-child(2){left:39%;animation-delay:-2s;width:70px}',
    '.wfx-ai>span:nth-child(3){left:94%;animation-delay:-1.2s;width:74px}',
    '@keyframes star{0%{opacity:.2;transform:rotate(-20deg)}8%,28%{opacity:1}53%,100%{opacity:0;transform:translate(-214px,78px) rotate(-20deg)}}',
  ].join(''),
  aurora: [
    '.wfx-ai{background:radial-gradient(circle,#d4fffaaa .6px,transparent 1px) 0 0/51px 31px,linear-gradient(165deg,#080c28,#133554 57%,#392878)}',
    '.wfx-ai>span{inset:-90% -10% 14%;background:radial-gradient(ellipse closest-side,#37efb000 63%,#49edc450 79%,#87fff7 86%,transparent 93%);filter:blur(1px);transform:rotate(-6deg);animation:veil 7s ease-in-out alternate infinite}',
    '.wfx-ai>span:nth-child(2){left:33%;bottom:21%;animation-delay:-4s;filter:hue-rotate(-21deg) blur(2px)}',
    '.wfx-ai>span:nth-child(3){background:repeating-linear-gradient(96deg,transparent 0 5px,#b7ffef44 6px,transparent 12px);opacity:.6;filter:none;mask-image:linear-gradient(black,transparent 94%)}',
    '@keyframes veil{to{transform:translate(4%,9%) rotate(3deg) scaleY(.88)}}',
  ].join(''),
};
