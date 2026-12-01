const paths = {
  search:'<circle cx="6.75" cy="6.75" r="3.75"/><path d="m9.5 9.5 3 3"/>',
  chevron:'<path d="m6 4 4 4-4 4"/>',
  package:'<path d="m8 1.75 5.5 3v6.5L8 14.25l-5.5-3v-6.5zm-5.5 3L8 8l5.5-3.25M8 8v6.25M5.25 3.25l5.5 3"/>',
  metadata:'<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 8h4m-4 3h4"/>',
  desktop:'<rect x="2" y="2.5" width="12" height="8.5" rx="1"/><path d="M8 11v3m-3 0h6"/>',
  downloads:'<path d="M8 2v8m-3-3 3 3 3-3M3 11v2.5h10V11"/>',
  documents:'<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 8h4m-4 3h4"/>',
  home:'<path d="m2 7 6-5 6 5m-10-1v8h8V6m-6 8v-4h4v4"/>',
  drive:'<rect x="2" y="4" width="12" height="8" rx="1"/><path d="M2 9h12m-3 1.5h1"/>',
  folder:'<path d="M2 12.5V4h4.5L8 5.5h6v7z"/>',
  up:'<path d="M8 13V3M4 7l4-4 4 4"/>',
};

export function transferIcon(kind){
  return '<svg class="impicon" viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[kind] || paths.folder) + '</svg>';
}
