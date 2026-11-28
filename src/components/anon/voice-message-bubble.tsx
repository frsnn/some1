import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { AnonColors, AnonFont, AnonRadius } from '@/constants/anon-theme';
import { formatAudioDuration, resolveChatMediaUrl } from '@/lib/messages';

const WAVE_BARS = [9, 15, 21, 13, 24, 18, 11, 22, 16, 25, 14, 19, 10, 23, 17, 12, 20, 11] as const;

type VoiceMessageBubbleProps = {
  storagePath: string;
  durationFallback: string;
  fromMe: boolean;
  timeLabel: string;
};

export function VoiceMessageBubble({
  storagePath,
  durationFallback,
  fromMe,
  timeLabel,
}: VoiceMessageBubbleProps) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const player = useAudioPlayer(audioUrl, { updateInterval: 150 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    let active = true;
    void resolveChatMediaUrl(storagePath)
      .then((url) => {
        if (active) setAudioUrl(url);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [storagePath]);

  useEffect(() => {
    if (status.didJustFinish) {
      player.pause();
      void player.seekTo(0).catch(() => undefined);
    }
  }, [player, status.didJustFinish]);

  const handleTogglePlay = async () => {
    if (!audioUrl) return;
    if (status.playing) {
      player.pause();
      return;
    }
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
      if (status.duration > 0 && status.currentTime >= status.duration - 0.15) {
        await player.seekTo(0);
      }
      player.play();
    } catch {
      // Ignore transient audio focus errors
    }
  };

  const progress =
    status.duration > 0 ? Math.min(1, Math.max(0, status.currentTime / status.duration)) : 0;

  const durationText = status.playing
    ? formatAudioDuration(status.currentTime)
    : status.duration > 0
      ? formatAudioDuration(status.duration)
      : durationFallback || '0:00';

  return (
    <View style={[styles.bubble, fromMe ? styles.ownBubble : styles.partnerBubble]}>
      <View style={styles.mainRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status.playing ? 'Sesli mesajı duraklat' : 'Sesli mesajı oynat'}
          disabled={!audioUrl || loadFailed}
          onPress={() => void handleTogglePlay()}
          style={({ pressed }) => [
            styles.playBtn,
            fromMe ? styles.ownPlayBtn : styles.partnerPlayBtn,
            (!audioUrl || loadFailed) && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          {status.playing ? (
            <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
              <Rect
                x={3.5}
                y={3}
                width={3}
                height={10}
                rx={1}
                fill={fromMe ? AnonColors.ink : AnonColors.white}
              />
              <Rect
                x={9.5}
                y={3}
                width={3}
                height={10}
                rx={1}
                fill={fromMe ? AnonColors.ink : AnonColors.white}
              />
            </Svg>
          ) : (
            <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
              <Path
                d="M4.5 3.2L12.8 8L4.5 12.8V3.2Z"
                fill={fromMe ? AnonColors.ink : AnonColors.white}
              />
            </Svg>
          )}
        </Pressable>

        <View style={styles.waveColumn}>
          <View style={styles.waveRow}>
            {WAVE_BARS.map((height, index) => {
              const threshold = (index + 1) / WAVE_BARS.length;
              const filled = progress >= threshold;
              return (
                <View
                  key={index}
                  style={[
                    styles.waveBar,
                    { height },
                    fromMe
                      ? filled
                        ? styles.ownBarActive
                        : styles.ownBarIdle
                      : filled
                        ? styles.partnerBarActive
                        : styles.partnerBarIdle,
                  ]}
                />
              );
            })}
          </View>
          <View style={styles.metaRow}>
            <Text style={[styles.durationText, fromMe && styles.ownDuration]}>
              {loadFailed ? 'Ses yüklenemedi' : durationText}
            </Text>
            <Text style={[styles.timeText, fromMe && styles.ownTime]}>{timeLabel}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    minWidth: 214,
    maxWidth: 268,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: AnonRadius.md,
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
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  playBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownPlayBtn: {
    backgroundColor: AnonColors.white,
  },
  partnerPlayBtn: {
    backgroundColor: AnonColors.ink,
  },
  waveColumn: {
    flex: 1,
    gap: 5,
  },
  waveRow: {
    height: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
  },
  waveBar: {
    width: 3,
    borderRadius: 2,
  },
  ownBarIdle: {
    backgroundColor: 'rgba(255, 252, 248, 0.34)',
  },
  ownBarActive: {
    backgroundColor: AnonColors.white,
  },
  partnerBarIdle: {
    backgroundColor: AnonColors.taupeLight,
  },
  partnerBarActive: {
    backgroundColor: AnonColors.ink,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  durationText: {
    color: AnonColors.charcoal,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '700',
  },
  ownDuration: {
    color: AnonColors.white,
  },
  timeText: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 9,
  },
  ownTime: {
    color: '#A8A29B',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.76,
  },
});
