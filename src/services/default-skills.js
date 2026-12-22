export const defaultSkills = [
  {
    name: "debugging",
    description: "Use to fix a bug, error, crash or unexpected behaviour",
    body: `1. Reproduce the problem first; if you cannot, say so in the report.
2. Find the root cause instead of hiding the symptom.
3. Make the smallest fix that works.
4. Add a test that catches the problem and run the tests.`,
  },
  {
    name: "code-review",
    description: "Use to review code, a diff or a pull request",
    body: "Do not change files. Look for correctness, security, data loss and missing tests. For each finding give the file, the line, how it breaks and a suggestion. Mark anything you are not sure about.",
  },
  {
    name: "writing-tests",
    description: "Use to write tests, raise test coverage or repair failing tests",
    body: "Use the project's existing test tool and style. Test behaviour, not internals. Cover edge and error cases. Run the tests and report the real result.",
  },
  {
    name: "ui-development",
    description: "Use for frontend, interface, screen, page, design, CSS, theme and component work",
    body: "Use the project's existing components and colour variables. Handle narrow screens, keyboard use, and empty, loading and error states.",
  },
];
