const FIELD_LABELS = {
  title:'标题', authors:'作者', author:'作者', year:'年份', venue:'期刊 / 会议',
  org:'单位', orgs:'单位', abstract:'摘要', doi:'DOI', arxiv_id:'arXiv',
  arxivId:'arXiv', url:'文献链接',
};

export const fieldLabel = field => FIELD_LABELS[field] || field;
