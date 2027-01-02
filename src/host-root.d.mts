// Types for src/host-root.mjs (plain JavaScript so the .mjs check scripts can import it).
export declare const OWNER_HOST_ROOT: '/pantheon';
export declare const REPO_DIR: string;
export declare const LOCAL_ROOT: string;
export declare function canonicalPath(p: string): string;
export declare function hostRoot(env?: NodeJS.ProcessEnv): string;
export declare function underHostRoot(p: string | undefined | null, root?: string): boolean;
export declare function realUnderHostRoot(p: string | undefined | null, root?: string): boolean;
export declare function hostDefaults(root?: string): {
  TMPDIR: string;
  ARIADNE_HOME: string;
  PLAYWRIGHT_BROWSERS_PATH: string;
  npm_config_cache: string;
  UV_CACHE_DIR: string;
  ARIADNE_SANDBOX_HOME: string;
};
