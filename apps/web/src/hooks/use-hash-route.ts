import { useCallback, useEffect, useState } from "react"
import { allNavItems, type SectionId } from "@/config/navigation"

function readSectionFromHash(): SectionId {
  const value = window.location.hash.replace(/^#\/?/, "")
  const match = allNavItems.find((item) => item.id === value)

  return match?.id ?? "overview"
}

export function useHashRoute() {
  const [section, setSection] = useState<SectionId>(readSectionFromHash)

  useEffect(() => {
    const onHashChange = () => setSection(readSectionFromHash())
    window.addEventListener("hashchange", onHashChange)

    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  const navigate = useCallback((nextSection: SectionId) => {
    if (readSectionFromHash() === nextSection) {
      setSection(nextSection)
      return
    }

    window.location.hash = `/${nextSection}`
  }, [])

  return { section, navigate }
}
