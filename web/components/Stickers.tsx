'use client';
export const stickerPacks=[
 {name:'Эмоции',items:['smile','laugh','love','wink','sad','wow']},
 {name:'Котики',items:['cat-smile','cat-love','cat-sad','cat-wow','cat-wink','cat-laugh']},
 {name:'Анимации',items:['anim-smile','anim-laugh','anim-love','anim-wow','anim-cat-love','anim-cat-wink']}
];
export function isSticker(id:string){return stickerPacks.some(p=>p.items.includes(id))}
export function Sticker({id}:{id:string}){
 const animated=id.startsWith('anim-'),cat=id.includes('cat-'),mood=id.split('-').pop();
 const love=mood==='love',sad=mood==='sad',wow=mood==='wow',wink=mood==='wink',laugh=mood==='laugh';
 return <svg className={'aioSticker'+(animated?' aioStickerAnimated':'')} viewBox="0 0 128 128" role="img" aria-label={id}>
 <g className="aioStickerMotion" strokeLinecap="round" strokeLinejoin="round">
 <ellipse cx="64" cy="114" rx="38" ry="6" fill="#19243a" opacity=".12"/>
 {cat&&<path d="M22 51L19 10Q20 5 26 9L54 30M74 30L102 9Q108 5 109 10L106 51" fill="#f5a85c" stroke="#ad6533" strokeWidth="3"/>}
 <circle cx="64" cy="65" r="48" fill={cat?'#ffc483':'#ffce55'} stroke={cat?'#ad6533':'#d99a25'} strokeWidth="3"/>
 <ellipse cx="45" cy="35" rx="20" ry="8" fill="#fff" opacity=".27" transform="rotate(-20 45 35)"/>
 {love?<g fill="#e94d70"><path d="M42 67C10 46 36 32 42 46C50 32 73 46 42 67Z"/><path d="M86 67C54 46 80 32 86 46C94 32 117 46 86 67Z"/></g>:<g fill="#49332b" stroke="#49332b" strokeWidth="4">{laugh?<path d="M33 55l9 -7 9 7m26 0 9 -7 9 7" fill="none"/>:<><ellipse cx="42" cy="54" rx="5" ry="8"/>{wink?<path d="M77 55q9 -9 18 0" fill="none"/>:<ellipse cx="86" cy="54" rx="5" ry="8"/>}</>}</g>}
 <g fill="#ef7c72" opacity=".65"><ellipse cx="30" cy="72" rx="9" ry="5"/><ellipse cx="98" cy="72" rx="9" ry="5"/></g>
 {cat&&<g stroke="#ad6533" strokeWidth="2"><path d="M17 70l20 5m-20 5 20 1m74-11-20 5m20 5-20 1"/><path d="M59 66h10l-5 5z" fill="#e87983"/></g>}
 {wow?<ellipse cx="64" cy="85" rx="11" ry="15" fill="#66382e"/>:sad?<path d="M46 92q18 -22 36 0" fill="none" stroke="#66382e" strokeWidth="5"/>:<><path d="M42 77Q64 88 86 77Q83 104 64 104Q45 104 42 77Z" fill="#66382e"/><path d="M51 97Q64 87 77 97Q64 108 51 97" fill="#f17c83"/></>}
 {sad&&<path d="M88 61Q72 83 88 85Q104 83 88 61" fill="#68b8ff"/>}
 </g></svg>
}
