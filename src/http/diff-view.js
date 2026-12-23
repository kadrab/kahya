const MAX_FILE_CHARS = 200_000;
const MAX_TOTAL_CHARS = 2_000_000;

/**
 * Prepares changes for the browser, one entry per file. Long and binary files are marked instead of
 * using up the space of the files after them.
 *
 * @param {import("../runtime/project-copy.js").Changes} changes
 */
export function diffView({ tree, patch, files }) {
  const sections = splitByFile(patch.toString("utf8"));
  let room = MAX_TOTAL_CHARS;
  return {
    tree,
    files: files.map((file, i) => {
      const { text, binary } = sections[i] ?? { text: "", binary: false };
      const limit = Math.min(MAX_FILE_CHARS, room);
      const shown = binary ? "" : text.slice(0, limit);
      room -= shown.length;
      return { ...file, binary, patch: shown, truncated: !binary && text.length > limit };
    }),
  };
}

/** Everything before the first hunk is header. A removed "-- comment" line is content, not a header. */
function splitByFile(patch) {
  const sections = [];
  let last = "";
  for (const part of patch.split(/^(?=diff --git )/m).filter(Boolean)) {
    const [title, ...lines] = part.trimEnd().split("\n");
    const start = lines.findIndex((line) => line.startsWith("@@"));
    const binary = lines.some((line, i) => (start < 0 || i < start) && line.startsWith("GIT binary patch"));
    const text = start < 0 ? "" : lines.slice(start).join("\n");
    // Replacing a file by a symlink gives two parts for the same path.
    if (title === last) sections.at(-1).text += "\n" + text;
    else sections.push({ text, binary });
    last = title;
  }
  return sections;
}
