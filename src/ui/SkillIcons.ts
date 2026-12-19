import type { SkillId } from '../config/constants.ts';

export const SKILL_ICON_SVGS: Record<SkillId, string> = {
  fireball: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <radialGradient id="g-fb" cx="50%" cy="55%" r="50%">
          <stop offset="0%" stop-color="#fff7cc" />
          <stop offset="55%" stop-color="#ff8c1a" />
          <stop offset="100%" stop-color="#dc2626" />
        </radialGradient>
      </defs>
      <path d="M24 5 C29 13 38 18 37 29 C36 37 30 43 24 43 C17 43 11 37 11 29 C11 21 17 17 18 11 C21 14 23 11 24 5 Z" fill="url(#g-fb)" />
      <circle cx="24" cy="30" r="6" fill="#fffbe6" />
    </svg>`,
  barrage: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="14" r="6.5" fill="#ff8c1a" stroke="#fff7cc" stroke-width="2" />
      <circle cx="13" cy="31" r="5.5" fill="#f59e0b" stroke="#fef08a" stroke-width="1.8" />
      <circle cx="35" cy="31" r="5.5" fill="#f59e0b" stroke="#fef08a" stroke-width="1.8" />
      <path d="M24 23 L24 38 M15 26 L22 36 M33 26 L26 36" stroke="#fde047" stroke-width="2.2" stroke-linecap="round" />
    </svg>`,
  giant_fireball: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <radialGradient id="g-giant" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="45%" stop-color="#ff6b1a" />
          <stop offset="100%" stop-color="#b91c1c" />
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="17" fill="url(#g-giant)" stroke="#fde047" stroke-width="2.2" />
      <circle cx="24" cy="24" r="8" fill="#fff7ed" opacity="0.9" />
    </svg>`,
  ricochet: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <polyline points="8,36 22,14 40,28" fill="none" stroke="#22d3ee" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
      <polygon points="41,29 33,29 38,21" fill="#facc15" />
      <circle cx="22" cy="14" r="4.5" fill="#facc15" />
    </svg>`,
  reflect: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M24 6 L39 12 V24 C39 33 32 40 24 43 C16 40 9 33 9 24 V12 Z" fill="rgba(192,132,252,0.28)" stroke="#c084fc" stroke-width="2.8" />
      <path d="M16 24 H31 M25 18 L32 24 L25 30" fill="none" stroke="#38bdf8" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>`,
  blink: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M10 34 L22 24 L15 24 L29 10 L26 21 L38 14 L23 30 L29 30 L15 40 Z" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1.6" stroke-linejoin="round" />
    </svg>`,
  swap: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M10 18 H34 M27 11 L35 18 L27 25" fill="none" stroke="#34d399" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M38 30 H14 M21 23 L13 30 L21 37" fill="none" stroke="#fde047" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>`,
  arcane_collapse: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="16" fill="none" stroke="#a855f7" stroke-width="2.4" stroke-dasharray="5 4" />
      <circle cx="24" cy="24" r="10" fill="rgba(124,58,237,0.35)" stroke="#38bdf8" stroke-width="2.4" />
      <path d="M24 5 V12 M24 36 V43 M5 24 H12 M36 24 H43" stroke="#e0f2fe" stroke-width="2.2" stroke-linecap="round" />
      <circle cx="24" cy="24" r="4.5" fill="#f0f9ff" />
    </svg>`,
  homing: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M9 36 C12 20 20 14 36 14" fill="none" stroke="#2dd4bf" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="5 3" />
      <circle cx="35" cy="14" r="6" fill="none" stroke="#5eead4" stroke-width="2.2" />
      <circle cx="35" cy="14" r="2.6" fill="#f0fdf4" />
      <path d="M35 5 V9 M35 19 V23 M26 14 H30 M40 14 H44" stroke="#5eead4" stroke-width="2" stroke-linecap="round" />
    </svg>`,
  meteor: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M8 10 L26 24 M14 7 L31 20 M6 18 L22 29" stroke="#fde047" stroke-width="2.6" stroke-linecap="round" />
      <circle cx="31" cy="30" r="10.5" fill="#dc2626" stroke="#fb923c" stroke-width="2.4" />
      <circle cx="29" cy="28" r="5.5" fill="#fef08a" opacity="0.88" />
      <ellipse cx="30" cy="42" rx="12" ry="2.8" fill="rgba(249,115,22,0.55)" />
    </svg>`,
  death_coil: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M11 35 C14 22 24 14 37 13" fill="none" stroke="#22c55e" stroke-width="4" stroke-linecap="round" />
      <circle cx="35" cy="14" r="7.5" fill="#052e16" stroke="#4ade80" stroke-width="2.6" />
      <circle cx="32.5" cy="13" r="1.5" fill="#86efac" />
      <circle cx="37.5" cy="13" r="1.5" fill="#86efac" />
      <path d="M12 18 H20 M16 14 V22" stroke="#86efac" stroke-width="2.4" stroke-linecap="round" />
    </svg>`,
  ice_bolt: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <polygon points="41,7 27,29 19,21" fill="#e0f2fe" stroke="#38bdf8" stroke-width="1.8" stroke-linejoin="round" />
      <polygon points="41,7 24,35 13,24" fill="rgba(56,189,248,0.68)" stroke="#bae6fd" stroke-width="1.8" stroke-linejoin="round" />
      <polygon points="21,27 8,40 16,22" fill="#0284c7" stroke="#7dd3fc" stroke-width="1.4" stroke-linejoin="round" />
      <path d="M9 17 L15 11 M31 39 L37 33" stroke="#e0f2fe" stroke-width="2" stroke-linecap="round" />
    </svg>`,
  ice_armor: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <polygon points="24,5 39,14 37,32 24,43 11,32 9,14" fill="rgba(56,189,248,0.28)" stroke="#7dd3fc" stroke-width="2.6" />
      <path d="M24 12 V36 M14 18 L34 30 M34 18 L14 30" stroke="#e0f2fe" stroke-width="2.2" stroke-linecap="round" />
    </svg>`,
  blizzard: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M12 18 C12 12 20 10 24 13 C28 9 37 12 37 18 C39 20 38 25 33 25 H15 C10 25 9 20 12 18 Z" fill="#7dd3fc" stroke="#e0f2fe" stroke-width="1.8" />
      <path d="M16 30 L13 39 M24 30 L21 40 M32 30 L29 39" stroke="#bae6fd" stroke-width="2.8" stroke-linecap="round" />
    </svg>`,
  raise_skeleton: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="19" r="10.5" fill="#e2e8f0" stroke="#4ade80" stroke-width="2.2" />
      <rect x="18" y="28" width="12" height="7" rx="2" fill="#e2e8f0" />
      <circle cx="20" cy="18.5" r="2.3" fill="#052e16" />
      <circle cx="28" cy="18.5" r="2.3" fill="#052e16" />
      <path d="M21 31 V35 M24 31 V35 M27 31 V35" stroke="#0f172a" stroke-width="1.8" />
    </svg>`,
  crypt_swarm: `
    <svg class="skill-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M8 24 L38 10 A24 24 0 0 1 38 38 Z" fill="rgba(34,197,94,0.24)" stroke="#4ade80" stroke-width="2.2" />
      <path d="M16 24 L22 20 L20 26 Z M25 18 L32 15 L29 22 Z M26 30 L33 27 L30 34 Z" fill="#86efac" />
    </svg>`,
};
