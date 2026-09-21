import { useRef, useEffect, useCallback, useState } from 'react'
import cytoscape from 'cytoscape'
import fcose from 'cytoscape-fcose'
import type { GraphVizNode, GraphVizEdge } from '../types'
import { nodeDisplayLabel } from '../lib/label'

cytoscape.use(fcose)

// LayoutMode is kata cycle 57's own real addition: 'concentric' assumes exactly one real center
// node to ring everything around, which is correct for a neighborhood view and meaningless for a
// whole-graph map that has no center at all. 'force' ('cose') is the real layout for that case.
// Defaults to 'concentric' so every pre-existing caller is unchanged.
export type LayoutMode = 'concentric' | 'force'

// COSE_MAX_NODES is where 'force' stops using cose and switches to fcose. It is a MEASURED line
// (kata cycle 58, cose headless on the real jobs graph): cose is O(n^2)-ish per iteration, so above
// ~500 nodes no iteration count rescues it - n=2,601 at numIter=100 blocked for 24s, and the real
// browser run at numIter=1000 froze the renderer past 180s.
//
// The old answer above that line was a degree-ranked concentric layout: fast, but it draws nothing
// except rings ("halos") - every node's position said only how many edges it had, never who it was
// connected to, so a 1,500-node map showed no clusters at all. fcose (spatial-grid repulsion plus a
// spectral initial placement) keeps the force layout's real answer - connected things sit together
// - at a cost cose can't touch. Measured headless, synthetic clustered graph:
//
//   n= 1528  m=  5000  quality 'draft'   =   0.4s     quality 'default' = 23.4s
//   n= 6000  m= 20000  quality 'draft'   =   1.6s
//
// 'default' is what fcose ships with and it is NOT fast at this size - hence 'draft' explicitly.
export const COSE_MAX_NODES = 350

// DENSE_NODES is where the drawing changes from "a few nodes with labelled arrows" to "a field of
// nodes": at 350+ nodes with thousands of edges, per-edge labels, arrowheads and bezier curves are
// pure clutter (and the slowest path cytoscape has), so edges become thin haystack lines.
const DENSE_NODES = COSE_MAX_NODES

interface Props {
  nodes: GraphVizNode[]
  edges: GraphVizEdge[]
  centerId?: number
  layout?: LayoutMode
  onNodeClick?: (nodeId: number) => void
}

// GRAPH_LABEL_LEN is deliberately much shorter than nodeDisplayLabel's own 100-char cap (kata
// cycle 41) - that cap was tuned for the list/detail views, which have real room and no
// competing labels nearby. On the canvas, every node's label competes for the SAME space as its
// neighbors', and a real high-degree hub (found live: node 4589, 310 real edges) turns long
// labels into an unreadable, overlapping mess. The FULL label is still one hover away (see the
// tooltip below), so nothing is actually lost - just not shown by default.
const GRAPH_LABEL_LEN = 22

function graphLabel(n: GraphVizNode): string {
  const full = nodeDisplayLabel(n)
  return full.length > GRAPH_LABEL_LEN ? full.slice(0, GRAPH_LABEL_LEN) + '…' : full
}

// Real, distinct color per real node type seen in production (kata cycle 45's own first ask:
// "color differentiation would be nice to show that this is a book and this is a book chunk").
// UNKNOWN_COLOR is the real fallback for any label not in this list, not a silent crash.
const TYPE_COLORS: Record<string, string> = {
  Book: '#f59e0b',
  BookChunk: '#fbbf24',
  Entity: '#a78bfa',
  Fact: '#34d399',
  Entry: '#2dd4bf',
  Note: '#f472b6',
  Reaction: '#fb923c',
  Resource: '#22d3ee',
  ResourceChunk: '#67e8f9',
}
const UNKNOWN_COLOR = '#3b82f6'

function colorFor(nodeType: string): string {
  return TYPE_COLORS[nodeType] ?? UNKNOWN_COLOR
}

// sizeFor scales a node by its own real degree (edge count) - kata cycle 45's own real addition,
// beyond what was explicitly asked: a 310-edge hub should visually read as a hub at a glance, not
// render as just another same-sized circle. Only the center node's real total degree is known
// here (edges.length from the neighborhood API) - a neighbor's own degree beyond this one-hop
// view isn't returned by the API, so neighbors get a smaller, fixed size instead of a fabricated
// number.
function sizeFor(degree: number): number {
  const size = 24 + Math.sqrt(degree) * 4
  return Math.min(80, Math.max(24, size))
}

export default function GraphViewer({ nodes, edges, centerId, layout = 'concentric', onNodeClick }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<cytoscape.Core | null>(null)
  const [tooltip, setTooltip] = useState<{ x: number; y: number; text: string } | null>(null)

  const buildElements = useCallback((): cytoscape.ElementDefinition[] => {
    const els: cytoscape.ElementDefinition[] = []
    const degree = centerId !== undefined ? edges.length : 0
    for (const n of nodes) {
      const isCenter = n.id === centerId
      // Real ordering (kata cycle 46), matching the user's own real request ("id order is
      // helpful too", grounded in a real 310-chunk book's own natural chunk_index sequence):
      // chunk_index when present, else the node's own id - the same rule sortEdges.ts uses for
      // the enumerated list, so the graph ring and the textual list always agree.
      const chunkIndex = n.props?.chunk_index
      const sortKey = typeof chunkIndex === 'number' ? chunkIndex : n.id
      els.push({
        data: {
          id: String(n.id),
          label: graphLabel(n),
          fullLabel: nodeDisplayLabel(n),
          nodeType: n.label,
          isCenter,
          size: isCenter ? sizeFor(degree) : sizeFor(1),
          sortKey,
        },
      })
    }
    for (const e of edges) {
      els.push({
        data: {
          id: `e${e.id}`,
          source: String(e.from),
          target: String(e.to),
          label: e.label,
        },
      })
    }
    return els
  }, [nodes, edges, centerId])

  useEffect(() => {
    if (!containerRef.current) return

    const elements = buildElements()

    if (cyRef.current) {
      cyRef.current.destroy()
    }

    if (elements.length === 0) {
      cyRef.current = null
      return
    }

    // Real fix (kata cycle 45's own second ask, "circle group around the node"): concentric
    // layout, keyed so the center node gets the highest concentric value (cytoscape places the
    // largest value in the middle) - every neighbor rings around it. Replaces the old cose/grid
    // split entirely: every real call into this component always has exactly one real center
    // (ExplorerPage's own neighborhood view), so a layout built around that shape is the right
    // default regardless of size, not just a fallback for huge neighborhoods.
    // Real layout selection (kata cycle 57). 'force' is for a whole-graph map, which has no
    // center to ring around - animation is off there deliberately, since animating a real
    // multi-thousand-node force simulation is where a map view actually becomes unusable.
    //
    // Size-aware as of kata cycle 58: cose is kept only where it was measured to finish, and above
    // COSE_MAX_NODES the map switches to fcose 'draft', which is still a real force layout (so
    // clusters show up) but finishes in about a second instead of blocking the tab.
    // Counted off `elements` rather than the prop so this stays self-contained inside the effect.
    const forceCount = elements.filter((e) => !(e.data as any).source).length
    const dense = layout === 'force' && forceCount > DENSE_NODES
    const layoutOptions =
      layout === 'force' && forceCount > COSE_MAX_NODES
        ? ({
            name: 'fcose',
            // 'draft', never the default - see COSE_MAX_NODES above (0.4s vs 23s at 1,528 nodes).
            quality: 'draft',
            randomize: true,
            animate: false,
            // Disconnected pieces get packed into a tidy grid instead of being flung to the
            // edges by repulsion, which is what produces the scattered-islands look.
            packComponents: true,
            nodeRepulsion: () => 6000,
            idealEdgeLength: () => 50,
            edgeElasticity: () => 0.45,
            gravity: 0.4,
            nodeSeparation: 60,
          } as any)
        : layout === 'force'
        ? ({
            name: 'cose',
            animate: false,
            nodeRepulsion: 8000,
            idealEdgeLength: 60,
            nestingFactor: 0.1,
            gravity: 0.25,
            numIter: 1000,
          } as any)
        : ({
            name: 'concentric',
            concentric: (node: cytoscape.NodeSingular) => (node.data('isCenter') ? 2 : 1),
            levelWidth: () => 1,
            // Real ordering within the ring (kata cycle 46) - without an explicit sort, cytoscape's
            // own within-level node placement isn't a guarantee worth relying on. sortKey (built
            // above) is chunk_index when present, else the node's own id.
            sort: (a: cytoscape.NodeSingular, b: cytoscape.NodeSingular) => a.data('sortKey') - b.data('sortKey'),
            minNodeSpacing: 45,
            animate: true,
            animationDuration: 400,
          } as any)

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      layout: layoutOptions,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': (ele: any) => colorFor(ele.data('nodeType')),
            label: 'data(label)',
            color: '#e2e8f0',
            'font-size': '11px',
            'text-valign': 'bottom',
            'text-margin-y': 8,
            // Dense maps size by each node's real degree (known here, unlike the one-hop
            // neighborhood view) so hubs read as hubs; otherwise the caller-computed size stands.
            width: dense ? (ele: any) => 6 + Math.min(30, Math.sqrt(ele.degree(false)) * 3) : 'data(size)',
            height: dense ? (ele: any) => 6 + Math.min(30, Math.sqrt(ele.degree(false)) * 3) : 'data(size)',
            'border-width': dense ? 1 : 2,
            'border-color': '#1e293b',
            // Labels only appear once zoomed in far enough to read them, instead of 1,500 labels
            // overprinting each other at the default zoom.
            'min-zoomed-font-size': dense ? 10 : 0,
          } as any,
        },
        {
          selector: 'node[?isCenter]',
          style: {
            'border-width': 3,
            'border-color': '#f8fafc',
          },
        },
        {
          selector: 'edge',
          style: dense
            ? ({
                width: 1,
                'line-color': '#64748b',
                opacity: 0.25,
                'curve-style': 'haystack',
                'haystack-radius': 0,
              } as any)
            : ({
                width: 2,
                'line-color': '#475569',
                'target-arrow-color': '#64748b',
                'target-arrow-shape': 'triangle',
                'curve-style': 'bezier',
                label: 'data(label)',
                'font-size': '9px',
                color: '#94a3b8',
                'text-rotation': 'autorotate',
                'text-margin-y': -10,
              } as any),
        },
        {
          selector: 'node:selected',
          style: {
            'border-color': '#f8fafc',
            'border-width': 3,
          },
        },
        {
          selector: 'node:active',
          style: {
            'overlay-opacity': 0.1,
          },
        },
      ],
    })

    cy.on('tap', 'node', (evt) => {
      const id = parseInt(evt.target.id(), 10)
      if (onNodeClick && !isNaN(id)) onNodeClick(id)
    })

    // Real, direct answer to "the text overlaps" beyond just shortening it: hovering any node
    // shows its own full, real label (the same one kata cycle 41 already made readable in the
    // detail panel) in a small floating tooltip - nothing is lost by shortening the on-canvas
    // label, it's one hover away.
    cy.on('mouseover', 'node', (evt) => {
      const pos = evt.target.renderedPosition()
      setTooltip({ x: pos.x, y: pos.y, text: evt.target.data('fullLabel') })
    })
    cy.on('mouseout', 'node', () => setTooltip(null))
    cy.on('pan zoom', () => setTooltip(null))

    cyRef.current = cy

    return () => {
      cy.destroy()
      cyRef.current = null
    }
  }, [buildElements, onNodeClick, layout])

  if (nodes.length === 0) {
    return (
      <div className="w-full h-full min-h-[400px] bg-slate-950 rounded-lg border border-slate-800 flex items-center justify-center text-slate-600 text-sm">
        No graph data to display
      </div>
    )
  }

  return (
    <div className="relative w-full h-full min-h-[400px]">
      <div
        ref={containerRef}
        className="w-full h-full min-h-[400px] bg-slate-950 rounded-lg border border-slate-800"
      />
      {tooltip && (
        <div
          className="absolute z-10 pointer-events-none bg-slate-800 border border-slate-700 rounded-md px-2 py-1 text-xs text-white max-w-xs break-words shadow-lg"
          style={{ left: tooltip.x + 12, top: tooltip.y + 12 }}
        >
          {tooltip.text}
        </div>
      )}
    </div>
  )
}
