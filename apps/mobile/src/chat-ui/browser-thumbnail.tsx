import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Pressable, Sheet, useTheme } from '../ui';

const THUMB_WIDTH = 176;
const THUMB_HEIGHT = 99;

export function BrowserThumbnail({ uri, label }: { uri: string; label: string }) {
  const { c, space, border } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ paddingHorizontal: space.md, paddingBottom: space.md }}>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="imagebutton"
        accessibilityLabel={`Enlarge ${label}`}
        hoverStyle={{ borderColor: c.lineStrong }}
        style={[styles.thumb, { borderWidth: border.hairline, borderColor: c.line, backgroundColor: c.sunken }]}
      >
        <Image source={{ uri }} resizeMode="cover" style={styles.fill} accessibilityIgnoresInvertColors />
      </Pressable>
      <Sheet visible={open} onDismiss={() => setOpen(false)} title={label}>
        <View style={[styles.large, { borderWidth: border.hairline, borderColor: c.line, backgroundColor: c.sunken }]}>
          <Image source={{ uri }} resizeMode="contain" style={styles.fill} accessibilityIgnoresInvertColors />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { width: THUMB_WIDTH, height: THUMB_HEIGHT, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  large: { width: '100%', aspectRatio: 16 / 9 },
});
