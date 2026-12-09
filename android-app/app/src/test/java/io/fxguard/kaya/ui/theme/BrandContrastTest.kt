/** Keep white-label action labels readable for bright and dark accent colors.
 * @owner Ersan Jahed Tabrizi <ersanjahedtabrizi@gmail.com>
 */
package io.fxguard.kaya.ui.theme

import androidx.compose.ui.graphics.luminance
import org.junit.Assert.assertTrue
import org.junit.Test

class BrandContrastTest {
    @Test fun actionTextMeetsNormalTextContrastForBrandPalette() {
        try {
            for (hex in listOf("#10B981", "#FFFFFF", "#000000", "#777777", "#757575", "#FFEE00", "#1100AA")) {
                KayaColors.applyBrandColor(hex)
                val background = KayaColors.Accent.luminance()
                val foreground = KayaColors.OnAccent.luminance()
                val contrast = (maxOf(background, foreground) + 0.05f) / (minOf(background, foreground) + 0.05f)
                assertTrue("Unreadable action color for $hex: $contrast", contrast >= 4.5f)
            }
        } finally { KayaColors.applyBrandColor(null) }
    }
}
