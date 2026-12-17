export interface Mutant { id: string; file: string; kind: "synthetic"|"resurrection"; diff: string; description: string; commit?: string; costUsd: number | null }
export async function plantMutant(target: any, worktree: string, cfg: any, tirion: any, git: any, memory: any): Promise<Mutant | any> { return {} as any; }
