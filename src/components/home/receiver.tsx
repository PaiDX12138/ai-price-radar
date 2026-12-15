import { memo } from "react";
import { AudioLines } from "lucide-react";

// Orthographic instrument face. The extrusion vector is the inverse of the
// face transform applied to a vertical screen offset; the side walls stay plumb.
const face = "matrix(.91 .292 -.5 .76 231 20)";
const offset = (z: number) => `translate(${z * .597} ${z * 1.087})`;
const points = [[-94, 35], [31, -62], [-28, -74], [53, 58], [85, -23], [-44, 67]];

function Materials() {
  return (
    <defs>
      <linearGradient id="qb-shell" x2=".35" y2="1">
        <stop stopColor="#fffefa" /><stop offset="1" stopColor="#dbdcd4" />
      </linearGradient>
      <linearGradient id="qb-wall" x1="0" y1="1" x2="1" y2=".445">
        {["#90928d", "#b3b6af", "#c7c8bf", "#a2a49c", "#babbb3", "#898c83", "#555951", "#74766c", "#5b5f55"].map((color, i) =>
          <stop key={i} offset={[0,.045,.13,.59,.715,.737,.77,.94,1][i]} stopColor={color} />
        )}
      </linearGradient>
      <linearGradient id="qb-metal" x2=".9" y2=".45">
        <stop stopColor="#50534a" /><stop offset=".23" stopColor="#f5f6f3" /><stop offset=".52" stopColor="#b5b7ad" />
        <stop offset=".78" stopColor="#888980" /><stop offset="1" stopColor="#494b43" />
      </linearGradient>
      <linearGradient id="qb-rim" x2=".25" y2="1">
        <stop stopColor="#777a70" /><stop offset="1" stopColor="#fffffa" />
      </linearGradient>
      <linearGradient id="qb-glass" x1=".15" x2=".6" y2="1">
        <stop stopColor="#ecffe5" stopOpacity=".19" /><stop offset=".41" stopColor="#ddffde" stopOpacity=".02" />
        <stop offset=".42" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#ceeac8" stopOpacity=".07" />
      </linearGradient>
      <radialGradient id="qb-phosphor">
        <stop stopColor="#233c25" /><stop offset=".72" stopColor="#15251b" /><stop offset="1" stopColor="#09130e" />
      </radialGradient>
      <linearGradient id="qb-beam" x2="0" y2="1">
        <stop stopColor="#abff27" stopOpacity="0" /><stop offset=".85" stopColor="#adff1b" stopOpacity=".23" />
        <stop offset="1" stopColor="#cdff4a" stopOpacity=".69" />
      </linearGradient>
      <pattern id="qb-lines" width="3" height="3" patternUnits="userSpaceOnUse">
        <path stroke="#e5ffdb" strokeOpacity=".095" d="M0 0h3" />
      </pattern>
      <pattern id="qb-grill" width="9" height="9" patternUnits="userSpaceOnUse">
        <circle cx="4" cy="5" r="2.1" fill="white" /><circle cx="4" cy="4" r="2.1" fill="#484b43" />
      </pattern>
      <filter id="qb-blur" x="-30%" y="-80%" width="160%" height="260%" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation="15" />
      </filter>
      <path id="qb-vents" d="M0 0v25" strokeLinecap="round" strokeWidth="5" />
      <rect id="qb-body" width="510" height="411" rx="36" />
      <rect id="qb-key" x="401" y="300" width="76" height="68" rx="14" />
      <g id="qb-screw">
        <circle r="7" fill="url(#qb-rim)" /><circle r="5.4" fill="url(#qb-metal)" />
        <path d="M-3 0h6M0 -3v6" stroke="#4f514b" strokeWidth="1.7" />
      </g>
    </defs>
  );
}

function Radar() {
  return (
    <>
      {[31,62,93,124].map(r => <circle key={r} r={r} fill="none" stroke="currentColor" strokeOpacity=".34" />)}
      <path d="M-133 0h266M0 -133v266M-87 -87L87 87M-87 87L87 -87" stroke="currentColor" strokeOpacity=".24" />
      <g className="qb-sweep">
        <path d="M0 0V-124A124 124 0 0 1 124 0Z" fill="url(#qb-beam)" />
        <path d="M0 0H125" stroke="currentColor" strokeWidth="2" />
      </g>
      {points.map(([cx, cy], i) => <g key={i} transform={`translate(${cx} ${cy})`}>
        <circle r="4" fill="currentColor" />
        <circle r="10" className="qb-pulse" style={{animationDelay: -i * .75 + "s"}} stroke="currentColor" fill="none" />
      </g>)}
      <circle r="5" fill="currentColor" />
    </>
  );
}

function Globe() {
  return (
    <g fill="none" stroke="currentColor">
      <g transform="rotate(21)">
        <circle r="107" strokeWidth="2" />
        {[-80,-50,0,50,80].map(y => <ellipse key={y} cy={y} rx={Math.sqrt(107 ** 2 - y ** 2)} ry="11" opacity=".55" />)}
        {[22,56,84,100].map((rx, i) => <ellipse key={rx} rx={rx} ry="107" className="qb-meridian" style={{animationDelay: -i * 1.5 + "s"}} />)}
      </g>
      <g transform="rotate(-26)">
        <ellipse rx="134" ry="35" strokeWidth="2" />
        <ellipse rx="134" ry="35" pathLength="100" strokeWidth="8" strokeLinecap="round" strokeDasharray="1 49" className="qb-orbit" />
      </g>
    </g>
  );
}

function Waves() {
  return (
    <g>
      {[92, 55, 0, -55, -92].map(y => <path key={y} d={`M-95 ${y}h190`} stroke="currentColor" strokeOpacity=".25" strokeDasharray="2 4" />)}
      {Array.from({ length: 37 }, (_, i) => {
        const x = (i - 18) * 6;
        const h = (113 - Math.abs(x) * .7) * (.45 + .55 * Math.abs(Math.sin(i * .32)));
        return <rect key={i} x={x - 2} y={-h} width="4" height={2 * h} className="qb-wave" style={{ animationDelay: -i * .13 + "s" }} fill="currentColor" />;
      })}
    </g>
  );
}

function Display({ mode }: { mode: number }) {
  return (
    <g transform="translate(194 205)" color="#c2ff55">
      <rect x="-173" y="-181" width="346" height="362" rx="32" fill="url(#qb-rim)" />
      <rect x="-170" y="-178" width="340" height="356" rx="30" fill="#343831" stroke="#1a1b19" strokeWidth="2" />
      <rect x="-162" y="-170" width="324" height="340" rx="24" fill="url(#qb-phosphor)" stroke="#040805" strokeWidth="4" />
      <circle r="139" stroke="currentColor" strokeOpacity=".54" strokeWidth="6" pathLength="360" strokeDasharray=".5 2.5" fill="none" />
      <circle r="137" stroke="currentColor" strokeWidth="11" pathLength="360" strokeDasharray=".7 29.3" fill="none" />
      <g key={mode} className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
        {mode === 0 ? <Radar /> : mode === 1 ? <Globe /> : <Waves />}
      </g>
      <g className="font-mono text-[13px] font-semibold" fill="currentColor" letterSpacing="1">
        <text x="-142" y="-140">CH.0{mode + 1}</text>
        <text x="142" y="151" textAnchor="end">{["SCAN", "WORLD", "API"][mode]}</text>
      </g>
      <path d="M-141 139v12m5-12v12m5-12v12m5-12v12m5-12v12m5-12v12m5-12v12" stroke="currentColor" strokeWidth="3" />
      <circle cx="135" cy="-145" r="4" fill="currentColor" />
      <rect x="-160" y="-168" width="320" height="336" rx="23" fill="url(#qb-lines)" />
      <rect x="-160" y="-168" width="320" height="336" rx="23" fill="url(#qb-glass)" />
    </g>
  );
}

function Controls({ mode }: { mode: number }) {
  return (
    <>
      <text x="438" y="53" textAnchor="middle" fill="#292c25" fontWeight="850" fontSize="19" letterSpacing="-1.3">Quote Board</text>
      <text x="438" y="71" textAnchor="middle" fill="#585c53" className="font-mono" fontSize="11" letterSpacing="2">QB—01</text>
      <g transform="translate(439 151)">
        <circle r="56" fill="none" stroke="#656960" strokeWidth="6" pathLength="120" strokeDasharray=".5 2.5" />
        <circle cy="3" r="49" fill="#484d42" opacity=".35" />
        <circle r="48" fill="#252a22" />
        {Array.from({length: 9}, (_, i) => <circle key={i} transform={offset(-i*2)} r="43" fill="url(#qb-metal)" />)}
        <g transform={offset(-17)}>
          <circle r="43" fill="url(#qb-shell)" stroke="white" />
          <circle r="39" fill="none" stroke="#696e64" strokeOpacity=".27" />
          <g style={{transform: `rotate(${mode * 75 - 75}deg)`}} className="motion-safe:transition-transform motion-safe:duration-500">
            <path d="M0 -42v18" stroke="#191d17" strokeWidth="5" />
          </g>
        </g>
      </g>
      <rect x="394" y="222" width="90" height="54" rx="5" fill="url(#qb-grill)" />
      <use href="#qb-key" transform={offset(3)} fill="#72756e" stroke="#fff" strokeWidth="4" />
      <use href="#qb-key" fill="#22251e" stroke="#292c27" strokeWidth="3" />
      <g className="motion-safe:transition-transform group-active:translate-x-1 group-active:translate-y-2">
        {[0,-4,-8].map(z => <use key={z} href="#qb-key" transform={offset(z)} fill="#7ea412" />)}
        <g transform={offset(-11)}>
          <use href="#qb-key" fill="#c1fa3b" stroke="#edffac" strokeWidth="2" />
          <AudioLines x={418} y={313} size={42} className="size-[42px]" strokeWidth={2.5} color="#192011" />
        </g>
      </g>
    </>
  );
}

const Housing = memo(function Housing() {
  return (
    <>
      <use href="#qb-body" transform={offset(77)} fill="#1a2511" opacity=".21" filter="url(#qb-blur)" />
      <use href="#qb-body" transform={offset(60)} fill="#30332a" stroke="#131613" strokeWidth="2" />
      {[55,49,43,37,31,25,19,13,7,1].map(z => <use key={z} transform={offset(z)} href="#qb-body" fill="url(#qb-wall)" />)}
      <use href="#qb-body" transform={offset(37)} fill="none" stroke="#393c34" strokeWidth="2" />
      <use href="#qb-body" transform={offset(35)} fill="none" stroke="white" strokeOpacity=".42" />
      <g transform="translate(55 419) skewX(28.8)">
        {Array.from({ length: 17 }, (_, i) => <use key={i} href="#qb-vents" x={i * 9} stroke="#393c34" />)}
        <rect x="318" y="-1" width="58" height="13" rx="6" fill="#33382c" />
        <circle cx="367" cy="5" r="3.5" fill="#beff28" />
      </g>
      <use href="#qb-body" fill="url(#qb-shell)" stroke="#c6c9be" />
      <rect x="2" y="2" width="506" height="407" rx="34" fill="none" stroke="white" strokeWidth="2" opacity=".8" />
      <use href="#qb-screw" x="488" y="22" />
      <use href="#qb-screw" x="488" y="389" />
      <path d="M375 36v339" stroke="#7a7d72" strokeOpacity=".32" />
      <path d="M377 36v339" stroke="#fff" strokeOpacity=".75" />
    </>
  );
});

export const Receiver = memo(function Receiver({ mode }: { mode: number }) {
  return (
    <svg aria-hidden viewBox="0 0 720 588" className="size-full overflow-visible select-none">
      <Materials />
      <g transform={face}>
        <Housing />
        <Display mode={mode} />
        <Controls mode={mode} />
      </g>
    </svg>
  );
});
