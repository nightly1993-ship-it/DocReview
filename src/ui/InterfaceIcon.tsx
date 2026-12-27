/** Decorative line icons. Visible text or the containing control names the action. */
const paths = {
  document: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M8 11h5M8 16l2.5 2.5L16 13',
  layout: 'M3 4h18v16H3zM3 9h18M9 9v11M13 13h4M13 16h2',
  pen: 'M14 5l5 5M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15zM13 20h8',
  expand: 'M9 4H4v5M15 4h5v5M9 20H4v-5m11 5h5v-5',
  restore: 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
  collapse: 'M3 4h18v16H3zM15 4v16M8 9l3 3-3 3',
  locate: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 1v5m0 12v5M1 12h5m12 0h5M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  chat: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10l-6 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Zm2 5h10M7 13h6',
  chevron: 'm6 9 6 6 6-6',
  check: 'm5 12 4 4L19 6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-9v.4',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  settings: 'M3 7h3m4 0h11M8 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM3 17h11m4 0h3m-5-2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  refresh: 'M20 10a8 8 0 1 0-.4 5M20 4v6h-6',
  copy: 'M10 8h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Zm6-4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2',
} as const;

export function InterfaceIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

export function DocumentIllustration({ review = false }: { review?: boolean }) {
  return (
    <svg className="docreview-illustration" aria-hidden="true" width="164" height="112" viewBox="0 0 164 112" fill="none">
      <ellipse cx="81" cy="98" rx="55" ry="5" fill="#e7ebfb" />
      <g strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
        <rect x="43" y="18" width="66" height="79" rx="7" transform="rotate(-10 76 58)" fill="#e0e6ff" stroke="#94a9f7" />
        <path d="M58 10h39l18 18v63a6 6 0 0 1-6 6H58a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6Z" fill="white" stroke="#4866ce"/>
        <path d="M97 10v13a5 5 0 0 0 5 5h13Z" fill="#cdd8ff" stroke="#4866ce"/>
        <path d="M66 31h21" stroke="#4564d4" strokeWidth="4"/>
        <path d="M66 43h34M66 78h22" stroke="#bac7ec" strokeWidth="3"/>
        {review ? <>
          <path d="M66 54h20" stroke="#ffdce3" strokeWidth="8"/>
          <path d="M63 54h26" stroke="#d45469"/>
          <path d="M66 66h30" stroke="#beefd8" strokeWidth="8"/>
          <path d="M63 69h36" stroke="#159470"/>
          <g transform="rotate(37 111 68)" stroke="#304fba">
            <path d="M105 47q0-4 4-4h5q4 0 4 4v37l-6.5 12-6.5-12Z" fill="#fbfcff"/>
            <path d="M105 52h13v31h-13z" fill="#6384ef"/>
            <path d="M111 56v23" stroke="#c3ceff"/>
          </g>
        </> : <>
          <rect x="65" y="53" width="12" height="14" rx="2" fill="#dfe7ff" stroke="#839cef"/>
          <path d="M84 55h16m-16 9h12" stroke="#b4c3f0" strokeWidth="3"/>
          <circle cx="111" cy="79" r="19" fill="#365bdb" stroke="white" strokeWidth="3"/>
          <path d="m103 79 5 5 10-11" stroke="white" strokeWidth="3"/>
        </>}
        <path d="M21 47h8m-4-4v8m105-27h10m-5-5v10" stroke="#889fef"/>
        <circle cx="31" cy="75" r="2.5" fill="#90adef"/>
        <circle cx="138" cy="49" r="2.5" fill="#69c4ac"/>
      </g>
    </svg>
  );
}
