const SIDE = 256
const MOST_CHARACTERS = 40_000
const QUALITIES = [0.88, 0.75, 0.6, 0.45, 0.3]

export async function toPhoto(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error('Dieses Bild lässt sich nicht öffnen. Nimm ein JPG oder PNG.')
  })
  const side = Math.min(picture.width, picture.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIDE
  const brush = canvas.getContext('2d')!
  brush.fillStyle = '#ffffff'
  brush.fillRect(0, 0, SIDE, SIDE)
  brush.imageSmoothingQuality = 'high'
  brush.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, SIDE, SIDE)
  picture.close()
  for (const quality of QUALITIES) {
    const photo = canvas.toDataURL('image/jpeg', quality)
    if (photo.length <= MOST_CHARACTERS) return photo
  }
  throw new Error('Dieses Bild ist zu groß.')
}
