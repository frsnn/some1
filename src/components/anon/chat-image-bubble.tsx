import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AnonColors, AnonFont, AnonRadius } from '@/constants/anon-theme';
import { resolveChatMediaUrl } from '@/lib/messages';

type ChatImageBubbleProps = {
  storagePath: string;
  fromMe: boolean;
  timeLabel: string;
  onExpand: (url: string) => void;
};

export function ChatImageBubble({
  storagePath,
  fromMe,
  timeLabel,
  onExpand,
}: ChatImageBubbleProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void resolveChatMediaUrl(storagePath)
      .then((url) => {
        if (active) setImageUrl(url);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [storagePath]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Fotoğrafı büyüt"
      disabled={!imageUrl}
      onPress={() => {
        if (imageUrl) onExpand(imageUrl);
      }}
      style={({ pressed }) => [
        styles.bubble,
        fromMe ? styles.ownBubble : styles.partnerBubble,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.imageFrame}>
        {imageUrl ? (
          <Image
            source={{ uri: imageUrl }}
            style={styles.image}
            contentFit="cover"
            transition={160}
          />
        ) : (
          <View style={styles.placeholder}>
            <Text style={styles.placeholderText}>
              {loadFailed ? 'Görsel yüklenemedi' : 'Fotoğraf yükleniyor…'}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.footer}>
        <Text style={[styles.hint, fromMe && styles.ownMeta]}>Büyütmek için dokun</Text>
        <Text style={[styles.time, fromMe && styles.ownMeta]}>{timeLabel}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bubble: {
    width: 228,
    padding: 8,
    borderRadius: AnonRadius.md,
    gap: 6,
  },
  partnerBubble: {
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
    borderBottomLeftRadius: 5,
  },
  ownBubble: {
    backgroundColor: AnonColors.ink,
    borderBottomRightRadius: 5,
  },
  imageFrame: {
    width: '100%',
    height: 256,
    borderRadius: AnonRadius.sm,
    overflow: 'hidden',
    backgroundColor: AnonColors.stoneSoft,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  placeholderText: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  hint: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '600',
  },
  time: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 9,
  },
  ownMeta: {
    color: '#A8A29B',
  },
  pressed: {
    opacity: 0.82,
  },
});
