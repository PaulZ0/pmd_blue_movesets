// On https://OWNER.github.io/REPO/, leave owner and repo empty for auto-detection.
// Set both explicitly for local previews with live GitHub access or a custom domain.
export const config = {
  owner: '',
  repo: '',
  branch: 'main',
  path: 'pokemon_moves.txt',
  pollMs: 90000,
  debounceMs: 5000,
  minimumCommitIntervalMs: 15000,
};
