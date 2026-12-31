/**
 * UI Design System - 字體常數
 * @see docs/spec/design-system-spec.md Section 7
 */

const FONT_FAMILY = "'PingFang SC', 'Microsoft YaHei', sans-serif"

const FONT_SIZES = Object.freeze({
  headline3: 26,
  titleLarge: 22,
  titleMedium: 20,
  titleSmall: 18,
  bodyLarge: 18,
  bodyMedium: 16,
  bodySmall: 14,
  caption: 14,
  overline: 12
})

const FONT_WEIGHTS = Object.freeze({
  light: 300,
  regular: 400,
  medium: 500,
  semiBold: 600,
  bold: 700
})

module.exports = { FONT_FAMILY, FONT_SIZES, FONT_WEIGHTS }
