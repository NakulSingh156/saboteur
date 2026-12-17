import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.js';

describe('loadConfig', () => {
  it('should load config with defaults', () => {
    const env = { TARGET_REPO: '/tmp/repo' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetRepo).toBe('/tmp/repo');
    expect(cfg.maxRunUsd).toBe(2);
  });

  it('should throw if TARGET_REPO is missing', () => {
    expect(() => loadConfig({}, '/cwd')).toThrow(ConfigError);
  });

  it('should validate positive numbers', () => {
    const env = { TARGET_REPO: '/tmp/repo', MAX_RUN_USD: '-1' };
    expect(() => loadConfig(env, '/cwd')).toThrow(ConfigError);
  });
});
