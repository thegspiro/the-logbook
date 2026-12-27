/** The props of the panel `AdminPageTabs` controls, so its ids match the tabs'. */
export const adminTabPanelProps = (idPrefix: string, id: string) => ({
  id: `${idPrefix}-panel-${id}`,
  role: 'tabpanel' as const,
  'aria-labelledby': `${idPrefix}-tab-${id}-label`,
});
