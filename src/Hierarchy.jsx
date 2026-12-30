import React, { useMemo, useState, useEffect, useRef } from 'react'
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  EyeOff,
  Crosshair,
  LockKeyhole,
  LockKeyholeOpen,
  Merge,
} from 'lucide-react'
import { Button } from './components/ui/button'
import {
  sceneTree,
  mergePlan,
  mergeState,
  applyHierarchy,
} from './sceneTree.js'

function GroupIcon() {
  return (
    <svg className="group-icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="5" y="0.5" width="6.5" height="6.5" rx="1" fill="#ffb721" />
      <rect x="1" y="8.5" width="6.5" height="6.5" rx="1" fill="#16bfff" />
      <rect x="9" y="8.5" width="6.5" height="6.5" rx="1" fill="#ff57ca" />
    </svg>
  )
}

function MeshIcon() {
  return (
    <svg
      className="mesh-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="7" />
      <ellipse cx="8" cy="8" rx="3" ry="7" />
      <path d="M2 4.5Q8 6.2 14 4.5M1 8H15M2 11.5Q8 9.8 14 11.5" />
    </svg>
  )
}

export default function Hierarchy({
  project,
  edit,
  face,
  selectFace,
  focusObject,
  focused,
}) {
  const tree = useMemo(() => sceneTree(project), [project, project.hierarchy])
  const { nodes, rows } = tree
  const [selected, choose] = useState(
    () => rows.find((n) => n.object === face?.mesh)?.id ?? 0,
  )
  const [closed, fold] = useState(new Set())
  const list = useRef()
  const node = nodes[nodes[selected]?.into ?? selected] ?? nodes[0]
  const plan = mergePlan(tree, node)
  const meshes = rows.filter((n) => n.object.isMesh)
  const relevant = useMemo(() => {
    const ids = new Set()
    for (const n of rows)
      if (n.object.isMesh || n.object.isGroup) {
        for (let k = n; k && !ids.has(k.id); k = nodes[k.parent]) ids.add(k.id)
      }
    return ids
  }, [tree])
  const groups = rows.filter((n) => n.children.some((c) => relevant.has(c.id)))
  const anyOpen = groups.some((n) => !closed.has(n.id))
  function reveal(n) {
    fold((prev) => {
      const next = new Set(prev)
      for (let k = nodes[n.parent]; k; k = nodes[k.parent]) next.delete(k.id)
      return next
    })
  }
  useEffect(() => {
    if (!face) return
    const n = rows.find((r) => r.object === face.mesh)
    if (n) {
      choose(n.id)
      reveal(n)
    }
  }, [face, face?.mesh])
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [node.id, node.parent])
  function select(n) {
    choose(n.id)
    selectFace(n.object.faceLookup?.[0] ?? null)
  }
  function change(n, patch) {
    return edit(
      () =>
        applyHierarchy(project, {
          ...project.hierarchy,
          [n.id]: { ...project.hierarchy?.[n.id], ...patch },
        }),
      'hierarchy',
    )
  }
  function merge() {
    if (
      edit(
        () => applyHierarchy(project, mergeState(project, plan)),
        'hierarchy',
      )
    ) {
      select(plan.target)
      reveal(plan.target)
    }
  }
  const hint = plan
    ? plan.title === 'Merge into parent'
      ? 'Merge into ' + plan.target.label
      : 'Combine ' +
        (plan.sources.length + 1) +
        ' meshes into ' +
        plan.target.label
    : 'Choose a mesh as the parent, or select a group with multiple meshes.'
  const visible = []
  let skip = 0
  for (const n of rows) {
    if (!relevant.has(n.id) || n.start < skip) continue
    visible.push(n)
    if (closed.has(n.id)) skip = n.end
  }
  return (
    <section className="scene-tree">
      <div className="tree-heading">
        <h3>Mesh groups</h3>
        <span className="muted">{meshes.length}</span>
        <button
          title={anyOpen ? 'Collapse all' : 'Expand all'}
          aria-label={anyOpen ? 'Collapse all' : 'Expand all'}
          onClick={() => fold(new Set(anyOpen ? groups.map((n) => n.id) : []))}
        >
          {anyOpen ? <ChevronsDownUp /> : <ChevronsUpDown />}
        </button>
      </div>
      <div
        className="tree-list"
        ref={list}
        role="tree"
        aria-label="3D object hierarchy"
      >
        {visible.map((n) => {
          const mesh = n.object.isMesh
          const branch = n.children.some((c) => relevant.has(c.id))
          const parent = nodes[n.parent]
          // Root wrappers affect icon choice only. Keep the imported tree intact.
          const topParent =
            branch &&
            (!parent || (parent.depth === 0 && /root/i.test(parent.label)))
          const rowFocus = focused?.mesh === n.object
          return (
            <div
              key={n.id}
              className="tree-row"
              role="treeitem"
              aria-label={n.label}
              aria-level={n.depth + 1}
              aria-selected={node.id === n.id}
              aria-expanded={branch ? !closed.has(n.id) : undefined}
              style={{ paddingLeft: Math.min(5, n.depth) * 9 + 2 }}
            >
              {branch ? (
                <button
                  aria-label={
                    (closed.has(n.id) ? 'Expand ' : 'Collapse ') + n.label
                  }
                  className="tree-arrow"
                  onClick={() => {
                    const next = new Set(closed)
                    if (!next.delete(n.id)) next.add(n.id)
                    fold(next)
                  }}
                >
                  <ChevronRight
                    style={{
                      transform: closed.has(n.id) ? 'none' : 'rotate(90deg)',
                    }}
                  />
                </button>
              ) : (
                <span className="tree-spacer" />
              )}
              <button
                className="tree-name"
                title={n.label}
                onClick={() => select(n)}
                style={{ opacity: n.hidden ? 0.5 : 1 }}
              >
                {mesh && !topParent ? <MeshIcon /> : <GroupIcon />}
                <span>{n.label}</span>
              </button>
              <button
                aria-label={(n.locked ? 'Unlock ' : 'Lock ') + n.label}
                disabled={parent?.locked}
                title="Lock 3D picking"
                aria-pressed={n.locked}
                onClick={() => change(n, { lock: !n.lock })}
              >
                {n.locked ? <LockKeyhole /> : <LockKeyholeOpen />}
              </button>
              {mesh ? (
                <button
                  title="Focus object"
                  aria-label={'Focus ' + n.label}
                  disabled={n.hidden || n.locked}
                  aria-pressed={rowFocus}
                  onClick={() => {
                    select(n)
                    focusObject(rowFocus ? null : n.object.faceLookup[0])
                  }}
                >
                  <Crosshair />
                </button>
              ) : (
                <span className="tree-spacer" />
              )}
              <button
                aria-label={(n.hidden ? 'Show ' : 'Hide ') + n.label}
                disabled={parent?.hidden}
                title="Viewport visibility"
                onClick={() => change(n, { hide: !n.hide })}
              >
                {n.hidden ? <EyeOff /> : <Eye />}
              </button>
            </div>
          )
        })}
      </div>
      <label className="tree-parent">
        Parent
        <select
          value={node.parent ?? ''}
          disabled={!node.id || node.locked || node.object.isBone}
          onChange={(e) => {
            const parent = Number(e.target.value)
            if (change(node, { parent })) reveal({ ...node, parent })
          }}
        >
          {!node.id && <option value="">Scene root</option>}
          {rows
            .filter(
              (n) =>
                relevant.has(n.id) &&
                (n.start < node.start || n.start >= node.end) &&
                (!n.object.isBone || node.parent === n.id),
            )
            .map((n) => (
              <option
                key={n.id}
                value={n.id}
                disabled={n.locked || n.world.determinant() === 0}
              >
                {'\u00a0'.repeat(Math.min(n.depth, 8) * 2) + n.label}
              </option>
            ))}
        </select>
      </label>
      <input
        key={node.id + '-' + node.label}
        type="text"
        aria-label="Object name"
        disabled={node.locked}
        defaultValue={node.label}
        maxLength={128}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.currentTarget.value = node.label
          if (['Escape', 'Enter'].includes(e.key)) e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const name = e.target.value.trim()
          if (name && name !== node.label) change(node, { name })
          else e.target.value = node.label
        }}
      />
      <div title={hint}>
        <Button
          className="w-full"
          variant="outline"
          size="sm"
          disabled={!plan}
          onClick={merge}
        >
          <Merge />
          {plan?.title ?? 'Merge into parent'}
        </Button>
      </div>
    </section>
  )
}
