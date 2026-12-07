const artwork = {
  arrow: <path d="M6 18 18 6M9 6h9v9" />,
  back: <path d="M19 12H5m7-7-7 7 7 7" />,
  bell: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12a2 2 0 0 0 4 0" />,
  browse: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 4.5 4.5" /></>,
  camera: <><path d="M3 7h4l2-3h6l2 3h4v13H3z" /><circle cx="12" cy="13" r="3.5" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.4a2.5 2.5 0 0 1 5-.1c0 1.2-.8 1.8-1.8 2.4-.6.4-.8.8-.8 1.7m0 2.7v.1" /></>,
  home: <path d="m3 10 9-7 9 7v10h-6v-7H9v7H3Z" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5m0-8v.1" /></>,
  lock: <><rect x="5.5" y="10" width="13" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  profile: <><circle cx="12" cy="8" r="3.2" /><path d="M5.5 20v-2a6.5 6.5 0 0 1 13 0v2" /></>,
  reports: <><rect x="6.5" y="3.5" width="11" height="17" rx="1.6" /><path d="M9.5 8.5h5m-5 3.5h5m-5 3.5h3" /></>,
  star: <path d="m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9Z" />,
}

export function Icon({ name }: { name: keyof typeof artwork }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {artwork[name]}
    </svg>
  )
}

export function Companion() {
  return (
    <svg className="companion-face" viewBox="0 0 32 24" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="30" height="22" rx="11" fill="currentColor" />
      <g className="companion-gaze">
        <g className="companion-eyes" fill="#FFFFFF">
          <rect x="10" y="8" width="3" height="7" rx="1.5" />
          <rect x="19" y="8" width="3" height="7" rx="1.5" />
        </g>
      </g>
    </svg>
  )
}
