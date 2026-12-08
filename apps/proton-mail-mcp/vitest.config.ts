import { defineConfig } from 'vitest/config';

// better-sqlite3 is a native addon — forks pool avoids worker-thread issues
export default defineConfig({
  test: {
    pool: 'forks',
  },
});
