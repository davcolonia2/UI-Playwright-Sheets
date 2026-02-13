function compareRows(row2, row3) {
  const len = Math.max(row2.length, row3.length);
  const results = [];
  for (let i = 0; i < len; i++) {
    const a = (row2[i] ?? '').toString();
    const b = (row3[i] ?? '').toString();
    results.push(a === b);
  }
  return results;
}

module.exports = compareRows;
