import { addPose, samplePose, type InspectClip, type ViewmodelPose } from './firstperson'

export const boucleDeRepos = (clip: InspectClip | null): InspectClip | null => (clip && clip.frames > 1 && clip.duration > 0 ? clip : null)

export function poseDuClip(clip: InspectClip, t: number, repos: ViewmodelPose): ViewmodelPose {
  const pose = samplePose(clip, t)
  if (!clip.additive) return pose
  const memeArme = pose.weapon && repos.weapon && pose.weapon.skeleton === repos.weapon.skeleton
  return {
    clip: clip.clip,
    viewmodel: addPose(repos.viewmodel, pose.viewmodel),
    ...(repos.weapon && { weapon: memeArme ? { ...addPose(repos.weapon, pose.weapon!), skeleton: repos.weapon.skeleton } : repos.weapon }),
  }
}
