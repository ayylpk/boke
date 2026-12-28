// Wide landscape for the library. The sky and foliage follow the selected season.
const repeat = (n,draw)=>Array.from({length:n},(_,i)=>draw(i)).join('');
const pine = (x,y,k)=>`<g transform="translate(${x} ${y}) scale(${k})">
  <path fill="var(--pine)" d="M0-115 -12-82 -7-83 -21-60 -13-62 -29-33 -19-37 -36-9 -3-13 -3 0H3V-13L37-9 17-38 30-34 13-62 22-60 8-84 14-81Z"/>
  <path class="winter-only" fill="#dae5ff" d="M0-115 -12-82 -4-87 0-85 3-90 10-87ZM-10-77 -21-60 -13-63 -7-62 2-70 9-68 17-64 9-77 1-75 -5-72ZM-19-54 -29-33 -19-38 -11-37 -2-45 10-41 8-47 22-43 13-57 3-52 -7-49 -12-52ZM-22-31 -36-9 -14-18 -6-17 0-23 7-18 15-21 32-14 19-30 10-27 1-33 -12-26Z"/>
</g>`;
const wing = (x,y,k)=>`<g transform="translate(${x} ${y}) scale(${k})">
  <path fill="#645477" d="M0 0h164v84H0z"/>
  <path fill="#413958" d="M-6 2 8-24H153L171 2Z"/>
  <path fill="var(--roof)" d="M-5-1 8-24H153L159-16H16L5-1Z"/>
  <path d="M0 4H164M0 35h164" stroke="#c49791" stroke-width="3"/>
  ${repeat(9,i=>`<g transform="translate(${i*18+6})">
    <path fill="#312c4c" d="M0 31V14a5 5 0 0 1 10 0V31ZM0 63V42H10V63Z"/>
    <path fill="${i%4===0?'#afa2bf':'#ffce89'}" d="M2 29V15a3 3 0 0 1 6 0V29ZM2 60V44H8V60Z"/>
    <path d="M5 12V29M1 19H10M1 49H10" stroke="#655071" stroke-width="1.2"/>
  </g>`)}
</g>`;

export const campus = `<svg class="campus" aria-hidden="true" viewBox="0 0 1160 208" preserveAspectRatio="xMaxYMid slice">
<defs>
  <linearGradient id="sky" x2="0" y2="1">
    <stop stop-color="var(--dusk)"/><stop offset=".46" stop-color="var(--haze)"/><stop offset=".8" stop-color="var(--sunset)"/>
  </linearGradient>
  <linearGradient id="shade">
    <stop stop-color="var(--night)"/><stop offset=".28" stop-color="var(--night)" stop-opacity=".93"/>
    <stop offset=".67" stop-color="var(--night)" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="sun"><stop stop-color="#fff2bc"/><stop offset="1" stop-color="#ffd794" stop-opacity="0"/></radialGradient>
  <pattern id="lights" width="17" height="21" patternUnits="userSpaceOnUse"><path d="M0 0h4v6H0zM10 13h4v6h-4Z" fill="#ffd693"/></pattern>
</defs>
<path fill="url(#sky)" d="M0 0h1160v208H0z"/>
<circle cx="715" cy="87" r="115" fill="url(#sun)"/><circle cx="715" cy="87" r="32" fill="#fff4ce"/>
<g fill="#ffedce" opacity=".66">
  <path d="M402 91Q482 87 526 87Q539 78 563 82Q574 72 597 77Q622 55 664 77L704 82 662 83 628 88ZM622 97 711 94 765 98Z"/>
  <path d="M926 76Q968 69 985 71Q1003 60 1026 64Q1044 44 1082 53L1144 66 1065 66 1036 72ZM759 48 798 45 848 46Z"/>
</g>
<path d="M302 156 450 82 471 88 534 63 605 115 661 98 682 106 752 77 785 92 834 63 903 119 955 101 998 107 1057 81 1160 106V208H302Z" fill="#73658e" opacity=".53"/>
<path d="M430 98 534 63 588 103 544 85 551 94 520 79ZM706 97 752 77 766 84 750 82 738 90ZM797 85 834 63 886 105 845 84 850 93 831 79Z" fill="#ffebdd" opacity=".77"/>
<path d="M260 94 346 81 474 125 566 104 665 140 828 103 916 115 1058 94 1160 39V208H260Z" fill="var(--hill)"/>
${repeat(31,i=>`<g transform="translate(${390+i*25} ${127+(i*13)%35})"><path d="M0 0h27v69H0z" fill="#484469"/><path d="M0 4h23v50H0z" fill="url(#lights)" opacity=".58"/></g>`)}
<g fill="#fff7d8">${repeat(68,i=>`<circle cx="${(i*263)%1160}" cy="${(i*31+i*i*7)%90}" r="${i%3===0?1.25:.76}"/>`)}
${[[357,28],[480,62],[620,28],[848,29],[1015,39],[765,16],[571,43]].map(([x,y])=>`<path transform="translate(${x} ${y})" d="M0-6 1-1 5 0 1 1 0 6 -1 1 -5 0 -1-1Z"/>`).join('')}</g>
<path d="M537 61 662 8M562 57 607 38" stroke="#ffe4d5" stroke-width="1" opacity=".7"/>
<g fill="none" stroke="#443352" stroke-width="1.6" stroke-linecap="round"><path d="M773 61q6-1 9 4 1-5 7-7m10-18q5 1 8 5 1-5 6-6m-61-5q4 1 5 4 2-4 5-4"/></g>
${wing(722,150,1.04)}${wing(916,144,1.15)}
<g transform="translate(900 0)">
  <path fill="#43395c" d="M-31 84H31V200H-31Z"/>
  <path fill="#9b6c79" d="M-31 89H10V195H-31Z"/>
  <path fill="#302a49" d="M-39 88 -24 69 -19 59 -10 53 -3 29 0 14 5 36 13 54 20 60 25 71 40 88Z"/>
  <path fill="var(--roof)" d="M-39 88 -24 69 -19 59 -10 53 -3 29 -5 54 -14 62 -19 73 -29 88Z"/>
  <path d="M-34 89H35M-35 134H35M0 33V7" stroke="#352c4a" stroke-width="3"/>
  <path d="M-33 88H34M-33 132H34" stroke="#ffce9a" stroke-width="2"/>
  <circle cy="111" r="17.5" fill="#ffda90" stroke="#372f51" stroke-width="4"/>
  <circle cy="111" r="13.5" stroke="#cb8859" fill="#fff2c9" stroke-dasharray="1 6"/>
  <path d="M-9 105 0 111 5 102" fill="none" stroke="#48375b" stroke-width="2.7" stroke-linecap="round"/>
  <path d="M-25 177V151a6 6 0 0 1 12 0V177Zm19 0V151a6 6 0 0 1 12 0V177Zm19 0V151a6 6 0 0 1 12 0V177Z" fill="#ffd991" stroke="#3d3650" stroke-width="3"/>
  <path d="M-29 156h58" stroke="#423057" stroke-width="2"/>
</g>
${[[521,201,.93],[542,208,1.28],[580,195,.83],[650,190,.56],[724,210,.77],[752,195,.75],[808,208,.53],[966,199,.63],[1018,196,.9],[1041,197,1.17],[1070,201,.8],[1147,213,1.62]].map(v=>pine(...v)).join('')}
<path d="M0 192Q284 144 482 173T798 193Q1000 175 1160 190V208H0Z" fill="var(--ground)"/>
<path d="M0 183Q494 132 723 208H0ZM808 208Q1011 171 1160 185V208Z" fill="var(--pine)"/>
<path d="M1160 8Q1042 82 966 43M1160 25Q1060 82 966 43M1101 48V205m-11-156h24" fill="none" stroke="#2b2643" stroke-width="1.5"/>
<path d="M1101 49v157M1088 52h27" stroke="#302641" stroke-width="5"/>
<g class="winter-only" fill="white" opacity=".72">${repeat(70,i=>`<circle cx="${390+(i*193+i*i*9)%770}" cy="${(i*53)%206}" r="${i%4===0?1.6:.9}"/>`)}</g>
<path fill="url(#shade)" d="M0 0h1160v208H0z"/>
</svg>`;

const paths = {
  all:'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
  'computer-basics':'M2 4h20v13H2zM8 21h8m-4-4v4M6 8l2 2-2 2m5 0h4',
  c:'M10 3H7a2 2 0 0 0-2 2v5l-2 2 2 2v5a2 2 0 0 0 2 2h3M14 3h3a2 2 0 0 1 2 2v5l2 2-2 2v5a2 2 0 0 1-2 2h-3',
  java:'M3 9h14v5a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6ZM17 10h2a3 3 0 0 1 0 6h-2M7 6c-2-2 2-2 0-4m5 4c-2-2 2-2 0-4',
  python:'M4 3h11a3 3 0 0 1 3 3v5H9a4 4 0 0 0-4 4v2H2V9h8M20 21H9a3 3 0 0 1-3-3v-4h9a4 4 0 0 0 4-4V7h3v9h-8M13 6h.4M11 18h.4',
  algorithms:'M9 3h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 8v4M5 16v-4h14v4',
  stack:'M2 7 12 2l10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  redis:'M4 7c0-2 4-4 8-4s8 2 8 4-4 4-8 4-8 2-8 4 4 4 8 4 8-2 8-4M4 7v10c0 2 4 4 8 4s8-2 8-4V7M4 12c0 2 4 4 8 4s8-2 8-4',
  nginx:'M3 12h6M9 12 21 6M9 12h12M9 12l12 6',
  mysql:'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14',
  ai:'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8ZM18.5 15.5l.7 2 2 1-2 1-.7 2-.7-2-2-1 2-1Z',
  books:'M3 5c3-1 6-1 9 1 3-2 6-2 9-1v13c-3-1-6-1-9 1-3-2-6-2-9-1ZM12 6v13',
  'yi-ri-wei-jian':'M6 3h12v18l-6-4-6 4Z',
  projects:'M2 6h8l2 3h10v11H2ZM7 13l2 2-2 2m5 0h4',
  other:'M5 12h.01M12 12h.01M19 12h.01',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  date:'M3 6h18v15H3zM3 10h18M8 3v5m8-5v5',
  clock:'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0ZM12 6v6l4 2',
  recent:'M5 5a9 9 0 1 1-2 10M4 2v5h5M12 7v5l4 2'
};
export const icon = key=>`<svg class="symbol" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]||paths.all}"/></svg>`;

// Small pen-and-ink illustrations, one for each subject.
const drawings = {
  'java-errors':`<rect x="12" y="15" width="97" height="74" rx="9" fill="#fff0dd"/>
    <path d="M13 34H108"/><path stroke="#d45d60" stroke-width="6" stroke-dasharray="1 10" d="M22 25H52"/>
    <path d="M29 50h30m-25 11h26M28 72h18" stroke="#8977b8" stroke-width="4"/>
    <path d="M83 40 115 91H52Z" fill="#ffba52"/><path stroke-width="6" d="M83 58v12m0 10v.5"/>`,
  'java-map':`<path fill="#7dd2ba" d="M12 24 43 14 78 24 109 14V81L78 92 43 82 12 92Z"/>
    <path d="M43 14 78 24V92L43 82Z" fill="#fff2b9"/>
    <path d="M22 67q10-37 31-10t33 7" stroke-dasharray="4 6" stroke-width="3"/>
    <path d="M60 35a24 24 0 1 1 48 0Q108 48 84 68 60 48 60 35Z" fill="#f58972"/>
    <circle cx="84" cy="34" r="10" fill="#fff7ea"/>`,
  'java-references':`<rect x="10" y="16" width="39" height="29" rx="6" fill="#cdaefb"/>
    <rect x="10" y="62" width="39" height="29" rx="6" fill="#ffc580"/>
    <path d="M49 31h10l13 21m-23 24h10l13-24h10m-6-7 7 7-7 7"/>
    <circle cx="99" cy="53" r="17" fill="#69cfbf"/>
    <path d="M22 30h15M22 76h15M94 53h10m-5-5v10" stroke-width="4" stroke="#fff"/>`,
  'memory-and-disk':`<path d="M28 16H84L101 33V93H20V16Z" fill="#9f91d0"/><path fill="#393657" d="M34 16h46v31H34Z"/>
    <path fill="#b8dbea" d="M49 16h31v31H49Z"/><path fill="#383453" d="M63 24h8v16h-8Z"/>
    <path fill="#fff1d8" d="M32 93V60H88V93Z"/><path stroke="#c76f67" d="M40 71h40M40 80h26"/>`,
  'network-basics':`<circle cx="61" cy="54" r="41" fill="#8ed4da"/><ellipse cx="61" cy="54" rx="18" ry="41"/>
    <path d="M21 54h80M61 13v82M26 34q34 10 70 0M26 74q34-10 70 0"/>
    <path fill="#ffb275" d="M70 52 80 96 89 80l13 13 9-9-14-13 17-7Z"/>`,
  'bytes-and-text':`<path fill="#fff6dc" d="M24 10H81L100 30V95H24Z"/><path d="M81 10v20h19" fill="#ff9d6e"/>
    <path d="M36 69h50M36 80h36" stroke="#af9cdb" stroke-width="4"/>
    <path d="M40 55 51 28 62 55M44 47h14M80 55V42q0-7-10-4m10 9q-16-4-11 6 3 5 11-2" stroke-width="4"/>`,
  'computer-basics':`<path fill="#afa1cd" d="M27 19 86 16 105 27V75L90 83H27Z"/><rect x="24" y="18" width="65" height="65" rx="7" fill="#fff5d6"/>
    <rect x="30" y="24" width="53" height="40" rx="6" fill="#384064"/>
    <path stroke="#baf5c4" stroke-width="3" d="m40 36 7 7-7 7m14 0h12"/>
    <path d="M63 73h17M94 35h6m-6 6h6"/><circle cx="36" cy="73" r="3" fill="#ff9458"/>
    <path fill="#ddd7f0" d="M25 86H87L95 96H15Z"/><path d="M29 90H80" stroke-dasharray="2 4"/>`,
  java:`<path d="M24 69 95 65 108 76 105 87 32 93 15 83V72Z" fill="#a19aff"/>
    <path d="M16 72 86 66 106 77 32 83Z" fill="#fff4c7"/><path d="M34 87 102 81" stroke="#fff"/>
    <path d="M80 37Q114 34 99 55Q94 62 80 59" stroke-width="9"/><path d="M80 37Q114 34 99 55Q94 62 80 59" stroke="#fff2ce" stroke-width="5"/>
    <path d="M30 31H87L83 63Q81 77 58 77T34 63Z" fill="#f68060"/>
    <ellipse cx="58.5" cy="31" rx="28.5" ry="7.5" fill="#fff3ca"/><ellipse cx="58" cy="32" rx="22" ry="4.8" fill="#7d4d4a"/>
    <path d="m51 48-8 7 8 7m14-14 8 7-8 7m-4-16-6 18" stroke="#fff8ea" stroke-width="3"/>
    <path d="M50 19c-9-8 9-10 0-17m14 18c-7-5 6-10 2-15" stroke="#937278"/>`,
  c:`<path d="M16 33 63 9l46 24v50L63 99 16 78Z" fill="#ed8969"/><path d="M16 33 62 53 109 33 63 9Z" fill="#ffe5a3"/><path d="M62 53v46l47-16V33Z" fill="#a4a6ff"/>
    <path d="M49 56q-23-16-23 2t23 18" stroke="#fff" stroke-width="7"/><path d="M87 53v23M76 69l21-8M77 54l19 21" stroke="white" stroke-width="4"/>`,
  python:`<path d="M23 44H83Q97 44 97 58V72Q97 83 84 83H33Q23 83 23 69Z" fill="#63bd9b"/>
    <path d="M29 45V31Q29 15 46 15H70Q82 15 82 29V41Q82 53 69 53H45Q32 53 32 66V72H22Q12 72 12 60V44H55" fill="#76addd"/>
    <path d="M91 66V80Q91 95 75 95H52Q39 95 39 81V70Q39 59 52 59H75Q88 59 88 46V39H100Q110 39 110 51V66H66" fill="#ffce63"/>
    <circle cx="42" cy="28" r="3.2" fill="#fff"/><circle cx="78" cy="82" r="3.2" fill="#fff"/>`,
  algorithms:`<path d="M60 27V46H25V73M60 46H97V73M60 46V87" stroke-width="4"/>
    <circle cx="60" cy="23" r="16" fill="#b09aea"/><circle cx="25" cy="72" r="14" fill="#72d8ba"/><circle cx="97" cy="72" r="14" fill="#ffc46c"/>
    <circle cx="60" cy="86" r="13" fill="#ff957a"/><path d="M55 21h10M20 72h10M55 86h10m27-14h10" stroke="white" stroke-width="4"/>`,
  stack:repeat(3,i=>`<path transform="translate(0 ${-i*21})" d="M11 78 60 55 109 78 60 101Z" fill="${['#8e8fde','#58cdb6','#ffcd7c'][i]}"/>`),
  redis:`<path d="M18 73 60 54 102 73 60 92Z" fill="#ffb3a7"/>
    <path d="M18 56 60 37 102 56 60 75Z" fill="#ffd7a8"/>
    <path d="M18 39 60 20 102 39 60 58Z" fill="#bfaef0"/>
    <circle cx="60" cy="39" r="10" fill="#fff8ec"/>
    <path d="M60 35v10m0 0v8m0-5h6" stroke-width="3.2"/>
    <path d="M30 25h9M26 42h7m76 10h8M91 70h7" stroke="#fff5e4" stroke-width="3"/>`,
  nginx:`<rect x="8" y="38" width="30" height="24" rx="5" fill="#fff5d6"/>
    <path d="M8 45h30M13 52h16M13 58h9" stroke-width="2"/>
    <path d="M42 50h11" stroke-width="2.6"/><path d="M56 50l-6-3.4v6.8Z" fill="#3d3650" stroke="none"/>
    <path d="M58 88V50a13 13 0 0 1 26 0v38Z" fill="#bfaef0"/>
    <path d="M66 88V52a5 5 0 0 1 10 0v36Z" fill="#fff8ec"/>
    <circle cx="77" cy="68" r="2.2" fill="#3d3650" stroke="none"/>
    <path d="M88 54 100 30M88 54h12M88 54l12 24" fill="none" stroke-width="2.4"/>
    <rect x="102" y="21" width="20" height="16" rx="4" fill="#ffcd7c"/>
    <rect x="102" y="46" width="20" height="16" rx="4" fill="#8ed4da"/>
    <rect x="102" y="71" width="20" height="16" rx="4" fill="#ffb3a7"/>`,
  mysql:`<ellipse cx="60" cy="28" rx="38" ry="14" fill="#bfaef0"/>
    <path d="M22 28v40q0 14 38 14t38-14V28" fill="#8ed4da"/>
    <ellipse cx="60" cy="68" rx="38" ry="14" fill="#8ed4da"/>
    <ellipse cx="60" cy="28" rx="38" ry="14" fill="#cdbdf5"/>
    <ellipse cx="60" cy="28" rx="25" ry="8.5" fill="#fff8ec"/>
    <path d="M50 27h16M50 31h10" stroke-width="2.6"/>
    <path d="M32 48h56M32 58h34" stroke="#fff5e4" stroke-width="3.2"/>
    <path d="M32 76q28 10 56 0" stroke="#fff5e4" stroke-width="3.2"/>`,
  ai:`<path d="M60 30V15" stroke-width="2.8"/><circle cx="60" cy="10" r="5" fill="#ffcd7c"/>
    <rect x="33" y="29" width="58" height="48" rx="15" fill="#bfaef0"/>
    <rect x="22" y="43" width="9" height="19" rx="4" fill="#ffb3a7"/><rect x="93" y="43" width="9" height="19" rx="4" fill="#ffb3a7"/>
    <rect x="45" y="43" width="34" height="18" rx="9" fill="#fff8ec"/>
    <circle cx="54" cy="52" r="4.2" fill="#3d3650" stroke="none"/><circle cx="70" cy="52" r="4.2" fill="#3d3650" stroke="none"/>
    <path d="M53 66q7 6 14 0" stroke-width="2.8"/>
    <path fill="#8ed4da" d="M43 81h38l6 15H37Z"/><path d="M51 86v5m8-5v5m8-5v5" stroke="#fff" stroke-width="3"/>
    <path d="m103 20 1.6 4.4 4.4 1.6-4.4 1.6-1.6 4.4-1.6-4.4-4.4-1.6 4.4-1.6Z" fill="#ffcd7c" stroke-width="1.6"/>`,
  books:`<path d="M12 24 62 16 112 24V86L62 80 12 88Z" fill="#fff8ec"/>
    <path d="M62 16 112 24V86L62 80Z" fill="#bfaef0"/>
    <path d="M24 40h28M24 52h28M24 64h20" stroke="#b09dde" stroke-width="3"/>
    <path d="M74 42h26M74 54h26M74 66h18" stroke="#fff8ec" stroke-width="3"/>
    <path d="M84 14l9 1.6v25l-4.5-3.6-4.5 4.4Z" fill="#ffcd7c"/>`,
  projects:`<path d="M19 85 7 25H49L59 36H110L102 85Z" fill="#ffc569"/><path d="M28 64V15H89V68" fill="#fff"/><path d="M37 25H67M37 34H76M37 43H60"/><path d="M17 88 22 51H115L103 88Z" fill="#ef8cac"/><path stroke="white" stroke-width="4" d="M40 62 50 69 40 76M58 76H80"/>`
};
drawings['yi-ri-wei-jian'] = drawings.books;
export function vignette({slug,category}) {
  return `<svg class="vignette" viewBox="0 0 134 108" aria-hidden="true" fill="none" stroke="#413853" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <ellipse cx="67" cy="95" rx="50" ry="5" stroke="none" fill="currentColor" opacity=".21"/>
    <g transform="translate(5 0) rotate(-5 65 55)">${drawings[slug]||drawings[category]||drawings.projects}</g>
    <path d="m115 8 2 7 7 2-7 2-2 7-2-7-7-2 7-2Z" fill="#ffcd65" stroke-width="1.5"/>
    <path d="M8 39h9m-4-5v10m106 29h7m-3-4v8" stroke="currentColor"/>
  </svg>`;
}
