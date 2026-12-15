/**
 * Shared static checks for the public GitHub workflow contract.
 *
 * Keep this parser deliberately narrow: it validates the workflow text that
 * is safe to inspect without executing Actions or requiring a YAML runtime.
 */

function stepBlocks(workflow) {
  const lines = workflow.split("\n");
  const starts = lines
    .map((line, index) => {
      const match = /^(\s*)-\s+name:\s*/.exec(line);
      return match ? { index, indent: match[1].length } : null;
    })
    .filter(Boolean);

  return starts.map((start, index) => {
    const next = starts[index + 1];
    const end = next?.index ?? lines.length;
    return {
      startLine: start.index + 1,
      text: lines.slice(start.index, end).join("\n"),
    };
  });
}

/**
 * Every step that invokes the release wrapper must carry the public beta
 * metadata explicitly. These values are non-secret and make About/release
 * provenance deterministic in the first public beta.
 */
export function releaseBuildContractFailures(workflow) {
  const failures = [];
  for (const block of stepBlocks(workflow).filter(({ text }) =>
    text.includes("pnpm release:build"),
  )) {
    const lines = block.text.split("\n");
    const commitLines = lines.filter((line) => /^\s*MW_GIT_COMMIT\s*:/.test(line));
    const channelLines = lines.filter((line) => /^\s*MW_UPDATE_CHANNEL\s*:/.test(line));
    const hasCommit =
      commitLines.length === 1 &&
      /^\s*MW_GIT_COMMIT\s*:\s*\$\{\{\s*github\.sha\s*\}\}\s*$/.test(commitLines[0]);
    const hasChannel =
      channelLines.length === 1 &&
      /^\s*MW_UPDATE_CHANNEL\s*:\s*beta\s*$/.test(channelLines[0]);

    if (!hasCommit) {
      failures.push(
        `release:build step at line ${block.startLine} must set MW_GIT_COMMIT: \${{ github.sha }}`,
      );
    }
    if (!hasChannel) {
      failures.push(
        `release:build step at line ${block.startLine} must set MW_UPDATE_CHANNEL: beta`,
      );
    }
  }
  return failures;
}
