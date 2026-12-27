export const BAG_COLORS = [
  { id: 'gul-kurusu', name: 'Gül Kurusu', hex: '#C06C84' },
  { id: 'bordo', name: 'Bordo', hex: '#7A1F3D' },
  { id: 'mercan', name: 'Mercan', hex: '#EE6C5B' },
  { id: 'lavanta', name: 'Lavanta', hex: '#9B84D6' },
  { id: 'nude-bej', name: 'Nude Bej', hex: '#C8A58B' },
  { id: 'gece-mavisi', name: 'Gece Mavisi', hex: '#1F345B' },
  { id: 'zumrut', name: 'Zümrüt', hex: '#1C7C63' },
  { id: 'altin', name: 'Altın', hex: '#C99A3B' },
  { id: 'siyah', name: 'Siyah', hex: '#23222A' },
  { id: 'seftali', name: 'Şeftali', hex: '#F29F7E' },
  { id: 'fusya', name: 'Fuşya', hex: '#D82E8A' },
  { id: 'mint', name: 'Mint', hex: '#5BB9A4' },
];

export function getBagColorById(colorId) {
  return BAG_COLORS.find((c) => c.id === colorId) || BAG_COLORS[0];
}
