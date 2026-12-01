export function parseFilterYear(value){
  const text = value.trim();
  return /^[0-9]{1,4}$/.test(text) ? Number(text) : null;
}

export function parseFilterYearRange(start, end){
  const from = parseFilterYear(start), to = parseFilterYear(end);
  return from !== null && to !== null && from <= to ? {range:[from,to]} : null;
}
