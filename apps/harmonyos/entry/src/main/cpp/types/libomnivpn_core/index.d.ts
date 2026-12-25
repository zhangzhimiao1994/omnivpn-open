export const startCore: (binPath: string, configPath: string, tunFd: number) => boolean;
export const stopCore: () => boolean;
export const isRunning: () => boolean;
