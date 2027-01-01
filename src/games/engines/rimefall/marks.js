// Stencil lettering cut for the race wordmark. Coordinates are in cap heights.
export const wordmark=`<svg class="wordmark" role="img" aria-label="Rimefall" viewBox="0 0 589 104">
<g fill="currentColor" fill-rule="evenodd" transform="translate(21,2) skewX(-11)">
<path d="M0 0H63L76 13V51L59 64L74 100H45L31 67H27V100H0ZM27 22V46H45L49 42V26L45 22Z"/>
<path d="M84 0H111V100H84Z"/>
<path d="M120 100V0H152L168 47L185 0H216V100H191V47L177 85H159L145 47V100Z"/>
<path d="M225 0H291V22H252V39H285V60H252V78H291V100H225Z"/>
<path d="M300 0H369L363 23H327V42H358L353 64H327V100H300Z"/>
<path d="M347 100L376 0H413L438 100H409L405 82H380L375 100ZM385 62H401L394 24Z"/>
<path d="M444 0H471V77H501V100H444Z"/>
<path d="M508 0H535V77H576L567 100H508Z"/>
</g></svg>`;

export const badge=`<svg class="badge" viewBox="0 0 47 32" aria-hidden="true"><path fill="currentColor" d="M0 30 18 2h10l-18 28ZM15 30 30 7l15 23H34l-4-7-5 7Z"/></svg>`;
const shapes={
  pencil:'M3 21l5-1 13-13-4-4L4 16 3 21Zm2-6 4 4M14 6l4 4',
  photo:'M3 7h4l1.6-3h6.8L17 7h4v13H3ZM16.4 13a4.4 4.4 0 1 0-8.8 0 4.4 4.4 0 1 0 8.8 0',
  grid:'M3 3h18v18H3ZM9 3v18M15 3v18M3 9h18M3 15h18',
  download:'M3 16v5h18v-5M12 3v12m-5-5 5 5 5-5',
  up:'M5 15l7-7 7 7',
  down:'M5 9l7 7 7-7',
  prior:'M6 5v14M18 5 8 12l10 7Z',
  next:'M18 5v14M6 5l10 7-10 7Z',
  book:'M12 5c-2.8-1.8-6.8-1.8-10-1v15c3.7-1.1 7.4-.8 10 1 2.6-1.8 6.3-2.1 10-1V4c-3.2-.8-7.2-.8-10 1ZM12 5v15M5 9h4M5 12h4m6 0 1.3 1.4L19 10',
  star:'m12 2 3 6.7 7 .85-5.2 4.9 1.37 7.05L12 17.8 5.8 21.5l1.39-7.05L2 9.55l7-.85Z',
  skis:'M3 20L11 4q2-2 3 1L6 21 3 20ZM11 20L19 4q2-2 3 1l-8 16-3-1ZM6 14l3 1M14 14l3 1',
  board:'M5 20c-1-1-1-3 0-5L14 4q2-3 5 0t0 5l-9 11q-2 2-5 0ZM12 7l5 4m-10 2 5 4',
  gear:'M9 3 4 5l-3 7 4 2 2-4v11h10V10l2 4 4-2-3-7-5-2q0 3-3 3T9 3ZM12 6v15M7 17l3-2M17 17l-3-2',
  plus:'M5 12h14M12 5v14',
  minus:'M5 12h14',
  layers:'M2 8l10-5 10 5-10 5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  mountain:'M2 19 10 5l4.6 7.4L17 9l5 10H2ZM7 11l3 1 2-1',
  lesson:'M2 9l10-5 10 5-10 5ZM6 11v6l6 3 6-3v-6M22 9v7',
  cup:'M6 4h12v5c0 4-2 7-6 7s-6-3-6-7ZM6 6H2q0 6 5 6M18 6h4q0 6-5 6M12 16v4M7 21h10',
  play:'M7 4l13 8-13 8Z',
  pause:'M8 5v14M16 5v14',
  sound:'M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8M19 4q7 8 0 16',
  mute:'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m0-6-6 6',
  settings:'M10 2h4l.7 2.6 2.1.9L19.4 4l2.3 3.3-1.9 2.1.5 2.2L23 13l-1.4 4-2.9-.1-1.5 1.6-.1 2.8-4 .9-1.6-2.3-2.4-.5-2 1.6-3-3 1.5-2.5-.8-2L2 12V8l2.7-.6L6 5.5 5.7 4 9 3M15 12a3.2 3.2 0 1 0-6.4 0 3.2 3.2 0 1 0 6.4 0',
  close:'M5 5l14 14M5 19 19 5',
  keyboard:'M2 5h20v14H2zM5 9h.2m3.2 0h.2m3.2 0h.2m3.2 0h.2m3.2 0h.2M5 12h.2m3.2 0h.2m3.2 0h.2m3.2 0h.2m3.2 0h.2M8 15.5h8',
  back:'M21 12H3m8-8-8 8 8 8',
  left:'M15 5l-7 7 7 7',
  right:'M9 5l7 7-7 7',
  refresh:'M4 11a8 8 0 1 1 2 7M4 4v7h7',
  video:'M3 7h12v11H3zM15 11l6-4v11l-6-4',
  guide:'M4 3v18M4 4c6-5 10 5 16 0v10c-6 4-10-5-16 0',
  target:'M2 12h5m10 0h5M12 2v5m0 10v5M20 12a8 8 0 1 0-16 0 8 8 0 1 0 16 0',
  wind:'M2 8h12a3 3 0 1 0-3-3M3 12h16a2.8 2.8 0 1 0-2-5M6 16h7a2.5 2.5 0 1 1-2.5 2.5',
  medal:'M7 3l5 7 5-7M4 3h16M18 15a6 6 0 1 0-12 0 6 6 0 1 0 12 0',
  check:'M4 12l5 5L20 6',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  day:'M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  dawn:'M1 17h22M6 17a6 6 0 0 1 12 0M12 4v3M3 8l2 2m14 0 2-2M5 21h14',
  storm:'M5 15a4 4 0 0 1 0-8 6 6 0 0 1 11-1 5 5 0 0 1 3 9M8 15l-2 4M13 15l-2 5M18 16l-2 4',
  full:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6'
};
export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${name==='pause'?4:1.9}"><path d="${shapes[name]}"/></svg>`;
}
