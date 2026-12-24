// 以冰晶簇和放射状切面强调层次。低阶保留足下薄冰，翼组自外向内逐级镶嵌。
export function CrystalField({ grade, id }: { grade: number; id: string }) {
  const ref = (part:string) => '#'+id+'-'+part;
  const paint = (part:string) => 'url('+ref(part)+')';
  const blades = [
    [7, 92,251, -25, .70], [8,96,224,-33,.93], [9,85,216,-22,1],
    [10,110,277,-47,.91], [11,80,184,-32,1.15], [12,91,197,-20,1.33],
    [13,104,285,-75,.91], [14,86,236,-9,1.47], [15,110,312,-110,1.02],
  ];
  return <g className="eq-crystal" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={id+'-ice'} x1="0" y1="0" x2=".96" y2=".12">
        <stop stopColor="var(--ice-light)" offset="0"/>
        <stop stopColor="#77e6f7" offset=".22"/>
        <stop stopColor="#0b729f" offset=".48"/>
        <stop stopColor="#33467c" offset=".5"/>
        <stop stopColor="#91d7e7" offset=".78"/>
        <stop stopColor="var(--eq-rank)" offset="1"/>
      </linearGradient>
      <radialGradient id={id+'-mist'}>
        <stop stopColor="#8cfff1" stopOpacity=".47"/>
        <stop offset=".55" stopColor="#339feb" stopOpacity=".23"/>
        <stop offset="1" stopColor="#399ad9" stopOpacity="0"/>
      </radialGradient>
      <g id={id+'-shard'} stroke="var(--ice-light)" strokeWidth=".9">
        <path fill={paint('ice')} d="M0-127 13-68 8-30 0 0-12-64Z"/>
        <path fill="#efffff" fillOpacity=".38" d="M0-127-4-64-12-64ZM13-68-4-64 8-30Z"/>
        <path fill="#082554" fillOpacity=".65" d="M0 0-4-64 8-30Z"/>
        <path fill="none" d="M0-127-4-64 13-68M-4-64 0 0"/>
      </g>
      <path id={id+'-snow'} d="M0-12Q1-1 9 0 1 1 0 12-1 1-9 0-1-1 0-12" fill="var(--ice-light)"/>
      <g id={id+'-icewing'}>
        {grade>=2 && <path d="M9 427Q43 414 122 427M34 432 52 423 63 429 100 416" stroke="var(--ice-light)" opacity=".6"/>}
        {grade>=3 && <use href={ref('shard')} transform="translate(55 426) rotate(-25) scale(.56 .32)"/>}
        {grade>=4 && <use href={ref('shard')} transform="translate(47 430) rotate(-62) scale(.38 .33)"/>}
        {grade>=5 && <g className="eq-ice-float">
          <use href={ref('shard')} transform="translate(27 319) rotate(9) scale(.45 .29)"/>
          <use href={ref('snow')} transform="translate(15 332) scale(.56)"/>
        </g>}
        {grade>=6 && <path d="M48 373 12 296 42 124 112 25M31 359 9 323 26 193" stroke="var(--ice-edge)" opacity=".56"/>}
        {grade>=9 && <ellipse cx="49" cy="171" rx="105" ry="207" fill={paint('mist')}/>}
        {grade>=10 && <g stroke="var(--ice-edge)" strokeWidth="1.2">
          <path d="M6 76 51 134 79 48 114 91M4 115 48 144 96 30 128 79"/>
          <path d="M18 169V76L51 20 93 82 123 20 154 69" opacity=".64"/>
        </g>}
        <g strokeWidth=".7" opacity={grade < 10 ? .73 : .94}>
          {blades.filter(([level])=>grade>=level).map(([level,x,y,rotation,scale])=>
            <use key={level} href={ref('shard')} transform={'translate('+x+' '+y+') rotate('+rotation+') scale('+scale+')'}/>)}
        </g>
        {grade>=11 && <g stroke="var(--ice-light)" opacity=".75">
          <path d="M10 125V238L16 245 10 253 4 245 10 238 M23 224V274L29 281 23 290 17 281 23 274"/>
          <path d="M40 210Q24 253 23 252L10 195" strokeDasharray="1.1 4" strokeWidth="2.5"/>
        </g>}
        {grade>=12 && <g className="eq-ice-flash">
          <use href={ref('snow')} x="26" y="104"/><use href={ref('snow')} x="48" y="53"/>
          <use href={ref('snow')} x="12" y="167"/><use href={ref('snow')} x="22" y="270"/>
        </g>}
        {grade>=13 && <g stroke="var(--ice-edge)">
          <path d="M9 62Q47 29 101 36L134 14 121 52M4 96Q72 36 127 55"/>
          <path d="M28 75 22 36 46 11 63 30 114 21" strokeDasharray="2 3"/>
          <use href={ref('shard')} transform="translate(56 91) rotate(-12) scale(.78 .64)"/>
        </g>}
        {grade>=14 && <g>
          <path d="M8 363 44 403 120 441M56 384 103 440" stroke="var(--ice-edge)" opacity=".73"/>
          <use href={ref('shard')} transform="translate(64 433) rotate(-18) scale(.87 .64)"/>
          <use href={ref('shard')} transform="translate(72 435) rotate(-60) scale(.7 .5)"/>
        </g>}
        {grade===15 && <g>
          <path d="M154 6 120 37 72 9 45 76-4 27 25 120 58 92 71 57 96 101 153 63Z"
            stroke="var(--ice-edge)" fill="var(--eq-rank)" fillOpacity=".19"/>
          <use href={ref('shard')} transform="translate(13 281) rotate(178) scale(.72 .82)"/>
          <use href={ref('shard')} transform="translate(64 125) rotate(-27) scale(1.1 1)"/>
          <use href={ref('shard')} transform="translate(82 132) rotate(4) scale(.85 .97)"/>
          <use href={ref('snow')} x="55" y="60" className="eq-ice-flash"/>
        </g>}
      </g>
    </defs>
    <ellipse cx="154" cy="433" rx="126" ry="12" stroke="var(--ice-light)" opacity=".48"/>
    <use href={ref('icewing')}/>
    <use href={ref('icewing')} transform="translate(308 0) scale(-1 1)"/>
  </g>;
}
