import type { CorridorActMeta } from '../types/corridor';

export const CORRIDOR_ACTS: readonly CorridorActMeta[] = [
  {
    id: 'orbit',
    index: 0,
    code: '01',
    anchorId: 'act-orbit',
    range: [0.0, 0.2],
    worldOrigin: [0, 0, 0],
  },
  {
    id: 'highway',
    index: 1,
    code: '02',
    anchorId: 'act-highway',
    range: [0.2, 0.42],
    worldOrigin: [0, -4, -18],
  },
  {
    id: 'terminal',
    index: 2,
    code: '03',
    anchorId: 'act-terminal',
    range: [0.42, 0.64],
    worldOrigin: [0, -2, -38],
  },
  {
    id: 'sea',
    index: 3,
    code: '04',
    anchorId: 'act-sea',
    range: [0.64, 0.84],
    worldOrigin: [0, -5, -60],
  },
  {
    id: 'command',
    index: 4,
    code: '05',
    anchorId: 'act-command',
    range: [0.84, 1.0],
    worldOrigin: [0, -1, -80],
  },
] as const;
