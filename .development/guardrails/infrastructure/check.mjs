export function checkScript(file, source, add) {
  const lines = source.split(/\r?\n/);
  const command = lines.find((line) => !/^\s*(#|$)/.test(line));
  if (
    !/^#!\s*\/(usr\/bin\/env |bin\/)bash\s*$/.test(lines[0]) ||
    command?.trim() !== "set -euo pipefail"
  )
    add(file, "strict-shell", "Bash strict mode");
  lines.forEach((line, i) => {
    if (
      !/^\s*#/.test(line) &&
      /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(\/bin\/)?(ba)?sh\b/.test(line)
    )
      add(file, "download-pipe", line.trim(), i + 1);
  });
}
