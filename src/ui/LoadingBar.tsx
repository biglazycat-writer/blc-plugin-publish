export function LoadingBar({ active = true, label }: { active?: boolean; label: string }) {
  return <div className="publisherLoadingBar" data-loading={active}
    role={active ? 'progressbar' : undefined} aria-label={active ? label : undefined} aria-hidden={!active}>
    <span className="publisherLoadingBarFill" />
  </div>
}
