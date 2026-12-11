export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Repeats until stable: stripping "<source" out of "<sou<sourcerce" would assemble a new delimiter.
export function stripRepeatedly(text: string, pattern: RegExp): string {
  let current = text;
  let previous: string;
  do {
    previous = current;
    current = current.replace(pattern, "");
  } while (current !== previous);
  return current;
}
