const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const SVG_ATTRIBUTES = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '2',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
  focusable: 'false'
};

const ICON_PATHS = {
  'ballot-box': 'M4 12h16a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7 12V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v8M9.5 7.5l2 2 3.5-3.5M9 16.5h6',
  bomb: 'M3 14a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 9l3-3M18.5 2.5h.01M21.5 2.5h.01M21.5 5.5h.01M7 14a3 3 0 0 1 3-3',
  briefcase: 'M4 7h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 13h18M12 12v2.5',
  burger: 'M4 10a8 6 0 0 1 16 0zM3 13.5c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1M4 17.5h16v.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z',
  cards: 'M10 7h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM8 17l-1.6.3a2 2 0 0 1-2.3-1.6L2.6 6.9a2 2 0 0 1 1.6-2.3L12 3.2a2 2 0 0 1 2.3 1.6l.4 2.2M14 11l2.5 3-2.5 3-2.5-3z',
  chat: 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 9h8M8 13h5',
  check: 'M4 12.5l5.5 5.5L20 7',
  'chevron-down': 'M5 8.5l7 7 7-7',
  'chevron-up': 'M5 15.5l7-7 7 7',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3.5 2',
  close: 'M5 5l14 14M19 5L5 19',
  coins: 'M3 9a6 6 0 1 0 12 0 6 6 0 1 0-12 0M17.5 9.6a6 6 0 1 1-7.9 7.9M9 7v4',
  cup: 'M6 9l1.5 11a1 1 0 0 0 1 .9h7a1 1 0 0 0 1-.9L18 9M5 9h14M6.8 14h10.4M10 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  dice: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM7.5 8a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0M15.5 8a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0M11.5 12a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0M7.5 16a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0M15.5 16a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0',
  'eight-ball': 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M10 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0M9.3 13.7a2.7 2.7 0 1 0 5.4 0 2.7 2.7 0 1 0-5.4 0',
  flag: 'M5 3v18M5 4h14v10H5M5 9h14M12 4v10M6.5 5.5h4v2h-4zM13.5 10.5h4v2h-4z',
  flame: 'M12 2.5c.5 3.5 6.5 6 6.5 12a6.5 6.5 0 0 1-13 0c0-2.5 1-4.5 2.5-6 .3 1.8 1 2.8 2.2 3.5C10 8.5 10.5 5 12 2.5z',
  gamepad: 'M7.5 7h9a5.5 5.5 0 0 1 5.4 6.5l-.6 3a2.6 2.6 0 0 1-4.6 1L15 15.5H9l-1.7 2a2.6 2.6 0 0 1-4.6-1l-.6-3A5.5 5.5 0 0 1 7.5 7zM8 9.5v3M6.5 11h3M14.5 11h.01M17.5 11h.01',
  heart: 'M12 20.5C7 17 3 13.5 3 9a4.8 4.8 0 0 1 9-2.3A4.8 4.8 0 0 1 21 9c0 4.5-4 8-9 11.5z',
  hourglass: 'M6 3h12M6 21h12M7.5 3v3.5c0 2.5 4.5 3.5 4.5 5.5s-4.5 3-4.5 5.5V21M16.5 3v3.5c0 2.5-4.5 3.5-4.5 5.5s4.5 3 4.5 5.5V21',
  key: 'M3 15.5a4.5 4.5 0 1 0 9 0 4.5 4.5 0 1 0-9 0M10.7 12.3L20 3M16.5 6.5l3 3M13.5 9.5l2 2',
  leaf: 'M20 4C9 4 4 8.5 4 14.5c0 1.5.5 3 1.5 4 1.5 1 2.5 1.5 4 1.5C16 20 20 15 20 4zM3 21.5c2-5.5 5-8.5 10-11',
  'light-bulb': 'M9 17c0-2-3-3.5-3-7.5a6 6 0 0 1 12 0c0 4-3 5.5-3 7.5zM9.5 21h5',
  lock: 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
  'money-bag': 'M9 7L7 3h10l-2 4M9 7h6M9 7c-3.5 2.5-5.5 6-5.5 9.5 0 3 2 4.5 5 4.5h7c3 0 5-1.5 5-4.5 0-3.5-2-7-5.5-9.5M10 14.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  'party-popper': 'M8 9l7 7L3 21zM12.5 8c0-2 1.5-3 1.5-5M16 11.5c2 0 3-1.5 5-1.5M15.5 8.5L18 6M8 4h.01M20 15.5h.01M21 3h.01',
  revolver: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M11.25 7a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0M15.55 9.5a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0M15.55 14.5a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0M11.25 17a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0M6.95 14.5a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0M6.95 9.5a.75.75 0 1 0 1.5 0 .75.75 0 1 0-1.5 0',
  rocket: 'M12 2.5c3 2.5 4.5 6 4.5 9.5v5h-9v-5c0-3.5 1.5-7 4.5-9.5zM7.5 12L4 15.5V19l3.5-2M16.5 12l3.5 3.5V19l-3.5-2M10.5 9.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M12 20v2',
  search: 'M4 10.5a6.5 6.5 0 1 0 13 0 6.5 6.5 0 1 0-13 0M15.2 15.2L21 21',
  'slot-machine': 'M5 4h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9h15M3 15h15M8 9v6M13 9v6M18 13h3V6M20.5 5a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0',
  smile: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8.5 14a4.2 4.2 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  snowflake: 'M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 4l3 3 3-3M9 20l3-3 3 3M17.4 5.4l-1.1 4.1 4.1 1.1M6.6 5.4l1.1 4.1-4.1 1.1M17.4 18.6l-1.1-4.1 4.1-1.1M6.6 18.6l1.1-4.1-4.1-1.1',
  stopwatch: 'M4.5 13.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0M12 9.5v4l2.5 1.5M9.5 2.5h5M12 2.5V6M18 7l1.5-1.5',
  swords: 'M3 3h2.5L16 13.5M3 3v2.5L13.5 16M19 13l-6 6M16 16l4.5 4.5M21 3h-2.5L12 9.5M21 3v2.5L14.5 12M5 13l6 6M8 16l-4.5 4.5M9.5 12L8 13.5',
  target: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M11.5 12a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0',
  'thumbs-up': 'M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7 11l4-7.5A2.5 2.5 0 0 1 13.5 6v3.5H19a2 2 0 0 1 2 2.3l-1.1 6.5a2 2 0 0 1-2 1.7H7',
  ticket: 'M4 6h16a1 1 0 0 1 1 1v2.5a2.5 2.5 0 0 0 0 5V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.5a2.5 2.5 0 0 0 0-5V7a1 1 0 0 1 1-1zM13.5 6v1.5M13.5 11v2M13.5 16.5V18',
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0zM7 5H4v1a4 4 0 0 0 3.5 4M17 5h3v1a4 4 0 0 1-3.5 4M12 14v4M8 21h8M9.5 21c0-1.7 1-3 2.5-3s2.5 1.3 2.5 3',
  user: 'M8.5 7.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M4.5 21a7.5 6.5 0 0 1 15 0',
  wrench: 'M20 7.5l-3 3-3.5-.5-.5-3.5 3-3a5.5 5.5 0 0 0-7 7L3.5 16a2.5 2.5 0 0 0 0 3.5l1 1a2.5 2.5 0 0 0 3.5 0l5.5-5.5a5.5 5.5 0 0 0 6.5-7.5z'
};

function pathFor(name) {
  if (!Object.hasOwn(ICON_PATHS, name)) {
    throw new Error(`Unknown icon: ${name}`);
  }
  return ICON_PATHS[name];
}

function classNameFor(extraClasses) {
  return extraClasses ? `icon ${extraClasses}` : 'icon';
}

export function createIcon(name, extraClasses = '') {
  const path = document.createElementNS(SVG_NAMESPACE, 'path');
  path.setAttribute('d', pathFor(name));

  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttribute('class', classNameFor(extraClasses));
  for (const [attribute, value] of Object.entries(SVG_ATTRIBUTES)) {
    svg.setAttribute(attribute, value);
  }
  svg.appendChild(path);
  return svg;
}

export function iconMarkup(name, extraClasses = '') {
  const attributes = Object.entries(SVG_ATTRIBUTES)
    .map(([attribute, value]) => `${attribute}="${value}"`)
    .join(' ');
  return `<svg class="${classNameFor(extraClasses)}" ${attributes}><path d="${pathFor(name)}"/></svg>`;
}
