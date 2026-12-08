const TARGET_CHARS = 800;
const HEADING = /^#{1,6}\s/;

function sections(content: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const line of content.split('\n')) {
    if (HEADING.test(line) && current.trim() !== '') {
      out.push(current);
      current = `${line}\n`;
    } else {
      current = `${current}${line}\n`;
    }
  }
  out.push(current);
  return out.filter((section) => section.trim() !== '');
}

function splitSection(section: string): string[] {
  const trimmed = section.trim();
  if (trimmed.length <= TARGET_CHARS) {
    return [trimmed];
  }
  const out: string[] = [];
  let current = '';
  for (const paragraph of trimmed.split(/\n[ \t]*\n/)) {
    if (current === '') {
      current = paragraph;
    } else if (current.length + paragraph.length + 2 > TARGET_CHARS) {
      out.push(current);
      current = paragraph;
    } else {
      current = `${current}\n\n${paragraph}`;
    }
  }
  out.push(current);
  return out;
}

export function chunkMarkdown(content: string): string[] {
  return sections(content).flatMap(splitSection);
}
