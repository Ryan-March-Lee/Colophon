function documentPageUrl(item) {
  const resolver = /^https?:\/\/(?:dx\.)?doi\.org\//i;
  const doiValue = (item.doi || '').trim().replace(/^doi\s*:\s*/i, '');
  try {
    const doi = resolver.test(doiValue) ? decodeURIComponent(new URL(doiValue).pathname.slice(1)) : doiValue;
    if (/^10\.\d{4,9}\/[^\s\x00-\x1f\x7f]+$/i.test(doi) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(doi)) {
      return 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
    }
  } catch (error) { /* An invalid DOI does not block the other links. */ }

  const savedUrl = (item.url || '').trim();
  if (/^https?:\/\//i.test(savedUrl)) {
    try {
      const url = new URL(savedUrl);
      if (!url.username && !url.password) return url.href;
    } catch (error) { /* No usable saved URL. */ }
  }

  const arxiv = (item.arxivId || '').trim()
    .replace(/^(?:arxiv\s*:\s*|https?:\/\/arxiv\.org\/(?:abs|pdf)\/)/i, '').replace(/\.pdf$/i, '');
  return /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i.test(arxiv)
    ? 'https://arxiv.org/abs/' + arxiv : '';
}

function documentSearchUrl(item) {
  const title = (item.title || '').trim().replace(/\s+/g, ' ');
  if (!title) return '';
  const firstAuthor = (item.authors?.[0] || '').trim();
  const qualifier = title.length < 24 ? firstAuthor || item.year : '';
  return 'https://www.bing.com/search?' + new URLSearchParams({q:qualifier ? title + ' ' + qualifier : title});
}

export function missingPdfHTML(item, esc) {
  const page = documentPageUrl(item);
  const search = documentSearchUrl(item);
  const link = (url, label, cssClass) =>
    '<a class="' + cssClass + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
    label + ' <span aria-hidden="true">↗</span></a>';
  return '<div class="rmissing"><div class="em">▤</div>' +
    '<p>这条文献缺少 PDF。<br>下载后，选择本地 PDF 文件补到这条文献。</p><div class="rmissing-actions">' +
    (page ? link(page, '打开文献页', 'btn primary') : '') +
    (search && !page ? link(search, '搜索文献', 'btn primary') : '') +
    '<button class="btn' + (page || search ? '' : ' primary') + '" data-act="reader-attach">选择 PDF 文件</button>' +
    (page && search ? link(search, '按标题搜索', 'linkbtn') : '') + '</div></div>';
}
