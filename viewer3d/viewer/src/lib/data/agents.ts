import { readData, type DrawCall } from './catalog'
import type { ArmsSkeleton } from '../viewer/skeleton'

export interface AgentModel {
  glb: string
  body: string
  skeleton: ArmsSkeleton
  drawCalls: Record<string, DrawCall[]>
}

export interface AgentEntry { id: string; index: number; name: string; model: string; team: 'ct' | 't' }

interface AgentIndex { agents: AgentEntry[]; models: Record<string, AgentModel> }

export const DEFAULT_AGENT = 'customplayer_ctm_st6_varianti'

export const loadAgents = () => readData<AgentIndex>('agents.json')
