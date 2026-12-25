export const formatDate = (dateStr: string): string =>
  dateStr ? new Date(dateStr).toLocaleString() : ""
