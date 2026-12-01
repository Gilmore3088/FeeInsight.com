// For people checking by hand: node src/rosetta/convert-cli.ts <file> <format>
// Prints the standard record as JSON. Exits 1 when the file, or any page of it, could not be read.

import { convertSource, FORMATS, type Format } from './convert.ts';

const [filePath, format] = process.argv.slice(2);
if (!filePath || !FORMATS.includes(format as Format)) {
  console.error(`usage: node src/rosetta/convert-cli.ts <file> <format>\nformats: ${FORMATS.join(', ')}`);
  process.exit(2);
}
try {
  const record = convertSource({ filePath, format: format as Format });
  console.log(JSON.stringify(record, null, 2));
  // The record is printed either way; anything not converted or not read is an error.
  const errors = [
    ...(record.notConverted ? [`not converted: ${record.notConverted}`] : []),
    ...record.pages.filter((p) => p.imageReadingError).map((p) => `page ${p.page}: ${p.imageReadingError}`),
  ];
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
} catch (err) {
  console.error(`${(err as Error).name}: ${(err as Error).message}`);
  process.exit(1);
}
