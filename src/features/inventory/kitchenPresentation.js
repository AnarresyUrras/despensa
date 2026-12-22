// Use the higher-contrast black/white foreground for a user-selected color.
export function kitchenLabelColor(color) {
  const channels = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map(value => value <= 0.04045
    ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#FFFFFF';
}

// A display-only label shared by the plan, editor and Lagerort selectors.
// Never rewrite a saved name or derive identity from the label.
export function kitchenFurnitureName(wallName, furnitureName) {
  const prefix = wallName.trim();
  let name = furnitureName.trim();
  const prefixes = [' – ', ' › ', ' - '].map(separator => prefix + separator);
  let existing;
  while ((existing = prefixes.find(candidate => name.startsWith(candidate)))) {
    name = name.slice(existing.length).trim();
  }
  return name ? `${prefix} – ${name}` : prefix;
}
