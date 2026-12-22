import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.js';
import { join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

describe('loadConfig', () => {
  it('should load config with defaults', () => {
    const env = { TARGET_REPO: '/tmp/repo' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetRepo).toBe('/tmp/repo');
    expect(cfg.maxRunUsd).toBe(2);
    expect(cfg.models.saboteur).toEqual([
      'nvidia:qwen/qwen4-35b-a3b',
      'nvidia:minimaxai/minimax-m3.1-flash',
      'google:gemini-3.1-flash-lite',
      'google:gemini-3.5-flash-lite',
    ]);
    expect(cfg.models.hunter).toEqual([
      'nvidia:qwen/qwen4-35b-a3b',
      'nvidia:moonshotai/kimi-k3.1-pro',
      'google:gemini-3.1-flash-lite',
      'google:gemini-3.5-flash-lite',
    ]);
    expect(cfg.tirionTimeoutS).toBe(420);
    expect(cfg.targetPrRepo).toBeUndefined();
    expect(cfg.targetFormatCmd).toBeUndefined();
  });

  it('defaults saboteurTimeoutS to the Tirion timeout', () => {
    expect(loadConfig({ TARGET_REPO: '/tmp/repo' }, '/cwd').saboteurTimeoutS).toBe(420);
    expect(loadConfig({ TARGET_REPO: '/tmp/repo', TIRION_TIMEOUT_S: '900' }, '/cwd').saboteurTimeoutS).toBe(900);
  });

  it('reads SABOTEUR_TIMEOUT_S', () => {
    const cfg = loadConfig({ TARGET_REPO: '/tmp/repo', TIRION_TIMEOUT_S: '900', SABOTEUR_TIMEOUT_S: '300' }, '/cwd');
    expect(cfg.saboteurTimeoutS).toBe(300);
    expect(cfg.tirionTimeoutS).toBe(900);
  });

  it('should parse TARGET_FORMAT_CMD as JSON array', () => {
    const env = { TARGET_REPO: '/tmp/repo', TARGET_FORMAT_CMD: '["npx","prettier","--write"]' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.targetFormatCmd).toEqual(['npx', 'prettier', '--write']);
  });

  it('defaults TARGET_FORMAT_CMD to the target Prettier when it is installed', () => {
    const repo = mkdtempSync(join(tmpdir(), 'sab-cfg-'));
    try {
      expect(loadConfig({ TARGET_REPO: repo }, '/cwd').targetFormatCmd).toBeUndefined();
      mkdirSync(join(repo, 'node_modules/.bin'), { recursive: true });
      writeFileSync(join(repo, 'node_modules/.bin/prettier'), '');
      expect(loadConfig({ TARGET_REPO: repo }, '/cwd').targetFormatCmd).toEqual(['node_modules/.bin/prettier', '--write']);
      expect(loadConfig({ TARGET_REPO: repo, TARGET_FORMAT_CMD: '["npx","biome","format","--write"]' }, '/cwd').targetFormatCmd)
        .toEqual(['npx', 'biome', 'format', '--write']);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('turns formatting off with an empty TARGET_FORMAT_CMD or []', () => {
    const repo = mkdtempSync(join(tmpdir(), 'sab-cfg-'));
    try {
      mkdirSync(join(repo, 'node_modules/.bin'), { recursive: true });
      writeFileSync(join(repo, 'node_modules/.bin/prettier'), '');
      expect(loadConfig({ TARGET_REPO: repo, TARGET_FORMAT_CMD: '' }, '/cwd').targetFormatCmd).toBeUndefined();
      expect(loadConfig({ TARGET_REPO: repo, TARGET_FORMAT_CMD: '[]' }, '/cwd').targetFormatCmd).toBeUndefined();
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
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

  it('should default runsDir and stateDir to <cwd>/runs and <cwd>/state', () => {
    const env = { TARGET_REPO: '/tmp/repo' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.runsDir).toBe('/home/user/proj/runs');
    expect(cfg.stateDir).toBe('/home/user/proj/state');
  });

  it('should resolve relative RUNS_DIR against cwd', () => {
    const env = { TARGET_REPO: '/tmp/repo', RUNS_DIR: 'runs' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.runsDir).toBe('/home/user/proj/runs');
  });

  it('should resolve relative STATE_DIR against cwd', () => {
    const env = { TARGET_REPO: '/tmp/repo', STATE_DIR: 'state' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.stateDir).toBe('/home/user/proj/state');
  });

  it('should resolve nested relative RUNS_DIR against cwd', () => {
    const env = { TARGET_REPO: '/tmp/repo', RUNS_DIR: 'runs/nested' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.runsDir).toBe('/home/user/proj/runs/nested');
  });

  it('should resolve nested relative STATE_DIR against cwd', () => {
    const env = { TARGET_REPO: '/tmp/repo', STATE_DIR: 'state/nested' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.stateDir).toBe('/home/user/proj/state/nested');
  });

  it('should resolve relative TARGET_REPO against cwd', () => {
    const env = { TARGET_REPO: 'target-repo' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.targetRepo).toBe('/home/user/proj/target-repo');
  });

  it('should keep absolute RUNS_DIR as is', () => {
    const env = { TARGET_REPO: '/tmp/repo', RUNS_DIR: '/var/lib/saboteur/runs' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.runsDir).toBe('/var/lib/saboteur/runs');
  });

  it('should keep absolute STATE_DIR as is', () => {
    const env = { TARGET_REPO: '/tmp/repo', STATE_DIR: '/var/lib/saboteur/state' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.stateDir).toBe('/var/lib/saboteur/state');
  });

  it('should keep absolute TARGET_REPO as is', () => {
    const env = { TARGET_REPO: '/home/user/other-repo' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.targetRepo).toBe('/home/user/other-repo');
  });

  it('should resolve relative RUNS_DIR and STATE_DIR against the worktree cwd', () => {
    const env = { TARGET_REPO: '/tmp/repo', RUNS_DIR: 'runs', STATE_DIR: 'state' };
    const cfg = loadConfig(env, '/home/ufo/state/wt/main');
    expect(cfg.runsDir).toBe('/home/ufo/state/wt/main/runs');
    expect(cfg.stateDir).toBe('/home/ufo/state/wt/main/state');
  });

  it('should default strykerCmd to Saboteur local node_modules stryker run', () => {
    const env = { TARGET_REPO: '/tmp/repo' };
    const cfg = loadConfig(env, '/home/user/proj');
    expect(cfg.strykerCmd).toEqual([resolve('/home/user/proj', 'node_modules/.bin/stryker'), 'run']);
  });

  it('should parse STRYKER_CMD as a JSON array', () => {
    const env = { TARGET_REPO: '/tmp/repo', STRYKER_CMD: '["npx","stryker","run"]' };
    const cfg = loadConfig(env, '/cwd');
    expect(cfg.strykerCmd).toEqual(['npx', 'stryker', 'run']);
  });
});