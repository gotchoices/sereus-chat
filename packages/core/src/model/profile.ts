import type { Result } from './result.js';

export type Profile = {
  name: string;
  avatarUri?: string | null;
};

export interface ProfileModel {
  get(): Promise<Result<Profile>>;
  save(profile: Profile): Promise<Result<void>>;
}
