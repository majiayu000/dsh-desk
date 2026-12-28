interface SearchableCatalogEntry {
  title: string
  package: string
  version: string
  summary: string
  category: string
  capabilities: readonly string[]
}

export function catalogPackageSpec(entry: Pick<SearchableCatalogEntry, 'package' | 'version'>): string {
  return `${entry.package}@${entry.version}`
}

export function searchCatalog<T extends SearchableCatalogEntry>(
  entries: readonly T[],
  selectedCategory: T['category'] | 'all',
  rawQuery: string,
): T[] {
  const query = rawQuery.trim().toLocaleLowerCase('zh-CN')
  return entries.filter((entry) => {
    if (selectedCategory !== 'all' && entry.category !== selectedCategory) return false
    const searchable = [entry.title, entry.package, entry.summary, ...entry.capabilities, catalogPackageSpec(entry)]
      .join(' ')
      .toLocaleLowerCase('zh-CN')
    return searchable.includes(query)
  })
}
