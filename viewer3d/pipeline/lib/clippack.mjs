import { readFileSync } from 'node:fs'

const MAGIC = 'SKM1'
const ROTATION = 32767

const span = (track) => track.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
const at = (event) => Math.round((event.m_flStartTime?.m_flValue ?? 0) * 1e4) / 1e4

export function readClip(file, settings) {
  const { duration, frames, additive, bones, parents, pos, rot, skeletonName, tracks, secondary = [] } = JSON.parse(readFileSync(file, 'utf8'))
  const { m_events: events = [], m_syncTrack: sync, m_rootMotion: root } = JSON.parse(readFileSync(settings, 'utf8'))
  const part = (from) => ({ skeleton: from.skeletonName, bones: from.bones, parents: from.parents, pos: from.pos, rot: from.rot, tracks: from.tracks })
  return {
    duration, frames, additive,
    events: events.map((event) => [at(event), event._class.replace(/^CNm|Event$/g, ''), event.m_name || event.m_ID || event.m_syncID || '', ...(event.m_secondaryID ? [event.m_secondaryID] : [])]),
    sync: (sync?.m_syncEvents ?? []).map(({ m_ID, m_startTime, m_duration }) => [m_ID, m_startTime.m_flValue, m_duration.m_flValue]),
    speed: root?.m_flAverageLinearVelocity ?? 0,
    parts: [part({ bones, parents, pos, rot, skeletonName, tracks }), ...secondary.map(part)],
  }
}

export function packClips(clips) {
  const rigs = []
  const values = []
  const rigOf = ({ skeleton, bones, parents, pos, rot }) => {
    const known = rigs.findIndex(({ name }) => name === skeleton)
    if (known >= 0) return known
    return rigs.push({ name: skeleton, bones, parents, rest: bones.map((_, bone) => [...pos[bone], ...rot[bone]].map((value) => Math.round(value * 1e5) / 1e5)) }) - 1
  }
  const packed = clips.map(([name, { duration, frames, additive, events, sync, speed, parts }]) => ({
    name, duration, frames, ...(additive && { additive: true }), ...(events.length && { events }), ...(sync.length > 1 && { sync }), ...(speed > 1 && { speed: Math.round(speed * 100) / 100 }),
    parts: parts.map((part) => {
      const scale = Math.max(1e-3, ...part.tracks.map(([move]) => span(move))) / ROTATION
      const begin = values.length
      let moves = ''
      for (const [move, turn] of part.tracks) {
        moves += (move.length > 3 ? 1 : 0) + (turn.length > 4 ? 2 : 0)
        for (const value of move) values.push(Math.round(value / scale))
        for (const value of turn) values.push(Math.round(Math.max(-1, Math.min(1, value)) * ROTATION))
      }
      return { rig: rigOf(part), at: begin, scale, moves }
    }),
  }))
  const head = Buffer.from(JSON.stringify({ rigs, clips: packed }))
  const padded = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, ' ')])
  const start = Buffer.alloc(8)
  start.write(MAGIC, 0, 'latin1')
  start.writeUInt32LE(padded.length, 4)
  const data = Buffer.alloc(values.length * 2)
  values.forEach((value, index) => data.writeInt16LE(value, index * 2))
  return Buffer.concat([start, padded, data])
}
