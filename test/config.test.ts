import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.js';

describe('loadConfig', () => {
  it('should load config with defaults', () => {
    const env = { TARGET_REPO: '/tmp/repo' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetRepo).toBe('/tmp/repo');
    expect(cfg.maxRunUsd).toBe(2);
    expect(cfg.models.saboteur).toEqual([
      'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia:minimaxai/minimax-m3.1-flash',
      'google:gemini-3.1-flash-lite',
    ]);
    expect(cfg.models.hunter).toEqual([
      'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia:moonshotai/kimi-k3.1-pro',
      'nvidia:qwen/qwen4-35b-a3b',
      'google:gemini-3.1-flash-lite',
    ]);
    expect(cfg.tirionTimeoutS).toBe(420);
    expect(cfg.targetPrRepo).toBeUndefined();
    expect(cfg.targetFormatCmd).toBeUndefined();
  });

  it('should parse TARGET_FORMAT_CMD as JSON array', () => {
    const env = { TARGET_REPO: '/tmp/repo', TARGET_FORMAT_CMD: '["npx","prettier","--write"]' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetFormatCmd).toEqual(['npx', 'prettier', '--write']);
  });

  it('should throw if TARGET_REPO is missing', () => {
    expect(() => loadConfig({}, '/cwd')).toThrow(ConfigError);
  });

  it('should validate positive numbers', () => {
    const env = { TARGET_REPO: '/tmp/repo', MAX_RUN_USD: '-1' };
    expect(() => loadConfig(env, '/cwd')).toThrow(ConfigError);
  });

  it('should load TARGET_PR_REPO when set', () => {
    const env = { TARGET_REPO: '/tmp/repo', TARGET_PR_REPO: 'owner/repo' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetPrRepo).toBe('owner/repo');
  });

  it('should throw when PUBLISH=1 but TARGET_PR_REPO is not set', () => {
    const env = { TARGET_REPO: '/tmp/repo', PUBLISH: '1' };
    expect(() => loadConfig(env, '/cwd')).toThrow(ConfigError);
  });

  it('should not throw when PUBLISH=0 and TARGET_PR_REPO is not set', () => {
    const env = { TARGET_REPO: '/tmp/repo', PUBLISH: '0' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.publish).toBe(false);
    expect(cfg.targetPrRepo).toBeUndefined();
  });

  it('should not throw when PUBLISH=1 and TARGET_PR_REPO is set', () => {
    const env = { TARGET_REPO: '/tmp/repo', PUBLISH: '1', TARGET_PR_REPO: 'owner/repo' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.publish).toBe(true);
    expect(cfg.targetPrRepo).toBe('owner/repo');
  });
});