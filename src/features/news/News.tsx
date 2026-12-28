export const useNews = () => ({ fresh: false, markRead: () => undefined })

export const NewsDialog = ({ open }: { open: boolean; onClose: () => void }) => (open ? null : null)
