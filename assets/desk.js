// A tiny workstation drawn on a 560 × 470 grid.
(() => {
  const repeat = (n, fn) => Array.from({length:n}, (_, i) => fn(i)).join('');
  const ink = '#274768', shade = '#8aa8c8', paper = '#fffdf2';
  const pine = repeat(4, i => `<path d="M${425-6*i} ${149+19*i}l${27+6*i} -${50+3*i} ${27+6*i} ${50+3*i}q-20 10 -${54+12*i} 0Z"
   fill="${['#6692b2','#497c9d','#375f80','#2b506f'][i]}"/>
   <path d="M${425-6*i} ${149+19*i}l${27+6*i} -${50+3*i} ${27+6*i} ${50+3*i}l-16 -4 -8 5 -12 -6 -9 6Z" fill="#f4fbff" stroke-width="1.4"/>`);
  const leaves = repeat(7,i => {
    const colors=['#709565','#a4be72','#61937c','#4c866c','#9bb76f','#458572','#afca91'];
    return `<g transform="translate(452 ${217-i*12}) scale(${i%2 ? 1 : -1} 1) rotate(${8-i*5})"><path d="M0 0Q-2-38 44-37Q41-3 0 0Z" fill="${colors[i]}"/><path d="M0 1L32-26" fill="none"/></g>`;
  });
  const keys = repeat(4,row => repeat(11,col => {
    if (row === 3 && col >= 3 && col < 8) return '';
    const w = row === 3 && col === 2 ? 101 : 14;
    return `<rect x="${col*17}" y="${row*9.6}" width="${w}" height="7.2" rx="1.6" fill="${col===10&&row===2 ? '#ec9862': row===0?'#afc6d9':'#fffdf6'}" stroke-width="1.45"/>`;
  }));
  const stars = [[70,158,1.05],[393,67,.88],[486,300,.6],[145,89,.58],[363,421,.62],[506,187,.6],[39,291,.65]];
  const star = `<path d="M0-10C1-2 2-1 9 0 2 1 1 2 0 10-1 2-2 1-9 0-2-1-1-2 0-10Z"/>`;
  const winter = repeat(3, i => `<g transform="translate(${[87,438,515][i]} ${[241,63,243][i]}) scale(${[.85,.65,.95][i]})" stroke="var(--accent)" stroke-width="1.7">${repeat(6,n=>`<path transform="rotate(${n*60})" d="M0 0V-14M-4-11 0-7 4-11"/>`)}</g>`);
  document.getElementById('desk').innerHTML = `
  <svg viewBox="0 0 560 470" fill="none" stroke-linecap="round" stroke-linejoin="round" focusable="false">
    <defs>
      <linearGradient id="glass" x2=".2" y2="1">
        <stop stop-color="#152e4b"/><stop offset="1" stop-color="#274a68"/>
      </linearGradient>
      <linearGradient id="case" x2=".9" y2=".5">
        <stop stop-color="#fffef6"/><stop offset="1" stop-color="#e0eaf2"/>
      </linearGradient>
      <pattern id="screen" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 1h4" stroke="#a9dfff" opacity=".12"/></pattern>
      <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(34)"><path d="M0 0v4" stroke="#254f79" opacity=".25"/></pattern>
    </defs>
    <circle cx="283" cy="225" r="194" fill="var(--tint)" opacity=".7"/>
    <g stroke="var(--accent)" opacity=".5">
      <circle cx="283" cy="225" r="211" stroke-dasharray="2 6"/>
      <ellipse cx="283" cy="221" rx="269" ry="81" transform="rotate(-28 283 221)" stroke-width=".85"/>
      <circle cx="57" cy="365" r="4" fill="var(--accent)"/>
      <circle cx="494" cy="86" r="5" fill="var(--bg)" stroke-width="1.6"/>
    </g>
    <g stroke="var(--accent)" fill="var(--bg)" stroke-width="1.8">
      ${stars.map(([x,y,s])=>`<g transform="translate(${x} ${y}) scale(${s})">${star}</g>`).join('')}
    </g>
    <g class="winter-only">${winter}</g>
    <g class="summer-only"><circle cx="396" cy="88" r="31" fill="#ffcb67"/><g stroke="#dda245" stroke-width="3">${repeat(12,i=>`<path transform="translate(396 88) rotate(${i*30})" d="M0-41v-8"/>`)}</g></g>
    <g class="autumn-only" fill="#e99a47" stroke="#9c5427" stroke-width="1.6">${stars.slice(0,4).map(([x,y],i)=>`<path transform="translate(${x-26} ${y+31}) rotate(${i*44})" d="M0 0Q-10-9 6-22Q18-4 0 0L-2 6 4-13"/>`).join('')}</g>
    <ellipse cx="273" cy="355" rx="222" ry="32" fill="var(--shadow)" opacity=".42"/>
    <ellipse cx="232" cy="396" rx="140" ry="14" fill="var(--shadow)" opacity=".48"/>
    <g stroke="${ink}" stroke-width="2.7">
      <!-- A pair of books under the pot -->
      <path d="M351 314 466 303 504 319 504 343 385 356 351 340Z" fill="#7198bf"/>
      <path d="M385 333 503 320V341L385 354Z" fill="#fffaf0"/>
      <path d="M395 339 496 328M402 344 488 334" stroke-width="1" opacity=".6"/>
      <path d="M385 333v21M351 314l34 19 119-14" fill="#acc5d8"/>
      <path d="M358 291 475 281 496 296 496 318 378 327 359 315Z" fill="var(--book)"/>
      <path d="M358 291 475 281 496 296 378 306Z" fill="#fffaef"/>
      <path d="M378 306v21m9-11 42-4m46-11v16m6-16v16" stroke-width="2"/>
      <path d="M452 251V145" stroke-width="6"/>
      <g class="winter-only">${pine}</g>
      <g class="not-winter">${leaves}</g>
      <g class="spring-only">
        ${repeat(4,i=>`<g transform="translate(${[429,467,488,442][i]} ${[165,125,176,104][i]})" stroke-width="1.5">${repeat(5,n=>`<ellipse rx="6" ry="9" cy="-7" transform="rotate(${n*72})" fill="#f7b1b2"/>`)}<circle r="4" fill="#ffda81"/></g>`)}
      </g>
      <path d="M419 241 427 284Q454 295 478 283L485 241Z" fill="#e79969"/>
      <path d="M466 246 461 288 478 283 485 244Z" fill="#c67552" stroke="none"/>
      <path d="M414 227Q453 232 489 226L487 241Q450 248 416 241Z" fill="#f4ae7c"/>
      <!-- Computer case -->
      <path d="M156 310 340 305 390 289V319L351 337 155 342Z" fill="${shade}"/>
      <path d="M156 320 351 316V337L155 342Z" fill="#b9c9d8"/>
      <path d="M315 91L394 117Q406 121 406 138L398 292Q398 305 387 309L347 327 309 304Z" fill="${shade}"/>
      <path d="M319 93 394 117Q406 121 406 138L398 292Q398 305 387 309L347 327 309 304Z" fill="url(#hatch)" stroke="none"/>
      <path d="M146 101 321 91Q348 90 350 115L356 303Q356 326 338 327L152 332Q132 332 131 312L124 125Q123 102 146 101Z" fill="url(#case)" stroke-width="3.5"/>
      <path d="M135 122Q134 112 148 111L321 101" stroke="#fff" stroke-width="4"/>
      ${repeat(7,i=>`<path d="M369 ${147+i*7}l24 3" stroke-width="3.2"/>`)}
      <path d="M152 121Q240 111 321 115Q332 115 332 128L336 242Q336 257 323 257L161 264Q146 264 145 250L141 138Q141 123 152 121Z" fill="#7996b2"/>
      <path d="M163 131Q230 123 315 125Q324 126 324 137L327 237Q326 247 317 248L166 254Q156 254 155 244L151 143Q151 133 163 131Z" fill="url(#glass)"/>
      <path d="M160 134 214 131 155 205 153 145Q153 137 160 134" fill="#a2d2e6" opacity=".09" stroke="none"/>
      <path d="M153 135 321 128 325 242 158 251Z" fill="url(#screen)" stroke="none"/>
      <g transform="translate(173 165) rotate(-2)" stroke="none" font-family="Consolas,monospace" font-weight="bold">
        <text y="13" font-size="18" fill="#a3e3ce">&gt;</text>
        <text x="21" y="13" font-size="16" fill="#fffbe5">Hello, world!</text>
        <text y="43" font-size="18" fill="#a3e3ce">&gt;</text><rect x="22" y="29" width="9" height="16" fill="#fbd298"/>
      </g>
      <path d="M152 286h26v25h-26Z" fill="#d6e0e9" stroke-width="2"/>
      <path d="m159 293 5 5-5 5m7 0h6" stroke-width="2"/>
      <path d="M223 289 333 285" stroke-width="7"/>
      <path d="M237 299 322 296" stroke="#92acc5" stroke-width="1.8"/>
      <circle cx="324" cy="310" r="4" fill="#ed9a5d" stroke-width="1.6"/>
      <!-- Cable and mouse -->
      <path d="M383 316C430 341 341 365 411 376" stroke-width="4"/>
      <g transform="translate(389 367) rotate(-12)">
        <rect width="47" height="37" rx="17" fill="#8da8c6"/><rect width="47" height="31" rx="15" fill="${paper}"/>
        <path d="M2 13h43M23 0v13" stroke-width="1.7"/>
      </g>
      <!-- Keyboard -->
      <path d="M107 350 341 344 372 385V396L96 404V393Z" fill="#94afce"/>
      <path d="M115 349 340 343 372 385 96 393Z" fill="#dde7ef"/>
      <g transform="matrix(1.18 -.032 .18 .97 119 352)">${keys}</g>
      <!-- Cup -->
      <path d="M77 297C32 275 43 339 74 334" stroke-width="13"/>
      <path d="M77 297C32 275 43 339 74 334" stroke="#f6f2e6" stroke-width="7"/>
      <path d="M67 280 73 340C73 357 139 359 139 340L144 280Z" fill="var(--cup)"/>
      <path d="M131 290 127 343 137 340 143 281" stroke="none" fill="#173148" opacity=".16"/>
      <ellipse cx="105.5" cy="280" rx="38.5" ry="10" fill="#fff8e5"/>
      <ellipse cx="105" cy="282" rx="30" ry="5" fill="#946452" stroke-width="1.5"/>
      <path d="M96 309 88 316 96 323m19-14 8 7-8 7m-12 4 6-22" stroke="#fff9e7" stroke-width="3"/>
      <path d="M94 259q-8-8 0-15t0-15m16 32q9-8 2-16t1-17" stroke="var(--accent)" stroke-width="2.1" opacity=".75"/>
    </g>
  </svg>`;
})();
