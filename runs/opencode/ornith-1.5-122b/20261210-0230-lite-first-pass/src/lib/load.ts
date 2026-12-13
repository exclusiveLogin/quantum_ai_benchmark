// Источник значений сцены — JSON в src/data/ (никаких значений в разметке). Модули импортируются
// декларативно; Vite инлайнит их в сборку режима lite («данные одним файлом»). Состояние загрузки
// и разделение источника данных от кода сохраняет корневой компонент (показывает скелет при старте).

import nodesRaw from '../data/nodes.json'
import accentsRaw from '../data/accents.json'
import channelsRaw from '../data/channels.json'
import presetsRaw from '../data/presets.json'
import logPoolRaw from '../data/logMessages.json'
import specCardsRaw from '../data/specs.json'
import topoCardsRaw from '../data/topologyCards.json'
import type { NodeData } from '../scene/types'

export interface SceneData {
  nodes: NodeData[]
  accents: { id: string; label: string; hex: string }[]
  channels: {
    id: string
    label: string
    color: string
    kind: 'impulses' | 'energy'
    baseRate: number
    amplitude: number
  }[]
  presets: {
    id: string
    label: string
    accent: string
    topology: string
    topologyAlt: string
    speed: number
    linkDensity: number
    pulseHz: number
    logMood: 'calm' | 'info' | 'pulse' | 'warn'
    activeNodes: number[]
  }[]
  logPool: {
    id: string
    level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT'
    moods: ('calm' | 'info' | 'pulse' | 'warn')[]
    source: 'core' | 'node'
    text: string
  }[]
  specCards: { id: string; title: string; lines: string[] }[]
  topologyCards: { id: string; label: string; desc: string }[]
}

/** Собрать все источники значений в один объект сцены. */
export function buildSceneData(): SceneData {
  return {
    nodes: (nodesRaw as { nodes: NodeData[] }).nodes,
    accents: (accentsRaw as { options: SceneData['accents'] }).options,
    channels: (channelsRaw as { channels: SceneData['channels'] }).channels,
    presets: (presetsRaw as { presets: SceneData['presets'] }).presets,
    logPool: (logPoolRaw as { messages: SceneData['logPool'] }).messages,
    specCards: (specCardsRaw as { cards: SceneData['specCards'] }).cards,
    topologyCards: (topoCardsRaw as { cards: SceneData['topologyCards'] }).cards,
  }
}

/** Асинхронная точка входа (состояние загрузки в UI): данные готовы — один вызов. */
export async function loadSceneData(): Promise<SceneData> {
  return buildSceneData()
}
