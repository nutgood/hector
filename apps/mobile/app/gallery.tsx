import { Redirect, useLocalSearchParams } from 'expo-router';
import { KeyRound, MessageSquare, MoreHorizontal, Pencil, Settings, Trash2 } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { View } from 'react-native';
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  Ellipsis,
  EmptyState,
  IconButton,
  Index,
  IndexRow,
  Kbd,
  Menu,
  Panel,
  Rule,
  type SchemeName,
  Screen,
  Section,
  Segmented,
  Sheet,
  StatusDot,
  Switch,
  Text,
  TextField,
  ThemeProvider,
  Toast,
  ToastProvider,
  useTheme,
  useToast,
  Wordmark,
} from '../src/ui';

export default function Gallery() {
  if (!__DEV__ && process.env.EXPO_PUBLIC_GALLERY !== '1') {
    return <Redirect href="/" />;
  }
  return <ForcedSchemeGallery />;
}

function ForcedSchemeGallery() {
  const outer = useTheme();
  const params = useLocalSearchParams<{ scheme?: string | string[] }>();
  const param = Array.isArray(params.scheme) ? params.scheme[0] : params.scheme;
  const initial: SchemeName = param === 'dark' || param === 'light' ? param : outer.scheme;
  const [scheme, setScheme] = useState<SchemeName>(initial);
  return (
    <ThemeProvider forcedScheme={scheme}>
      <ToastProvider>
        <GalleryBody scheme={scheme} onSchemeChange={setScheme} />
      </ToastProvider>
    </ThemeProvider>
  );
}

function GalleryBody({ scheme, onSchemeChange }: { scheme: SchemeName; onSchemeChange: (s: SchemeName) => void }) {
  const { space, layout } = useTheme();
  const toast = useToast();
  const [plan, setPlan] = useState<'personal' | 'family' | 'pro'>('family');
  const [notify, setNotify] = useState(true);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [stored, setStored] = useState(false);
  const [thread, setThread] = useState('weekend-plans');
  const [name, setName] = useState('');
  const [note, setNote] = useState('Book the plumber for Friday evening, after 17:00.');

  return (
    <>
      <Screen
        title="Design system"
        monoTitle
        right={
          <Segmented
            style={{ width: 168 }}
            options={[
              { value: 'dark', label: 'dark' },
              { value: 'light', label: 'light' },
            ]}
            value={scheme}
            onChange={onSchemeChange}
          />
        }
        scroll
        contentStyle={{ paddingHorizontal: space.lg, width: '100%' }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: layout.readingWidth,
            alignSelf: 'center',
            gap: space.xxxl,
            paddingTop: space.xxxl,
            paddingBottom: space.huge,
          }}
        >
          <Section ordinal="01" label="Brand">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xxl }}>
              <Wordmark size={18} />
              <Wordmark size={28} />
            </View>
            <Wordmark size={56} />
          </Section>

          <Section ordinal="02" label="Type">
            <Text variant="hero">Hero 56</Text>
            <Text variant="display">Display 36 — Your household&apos;s assistant.</Text>
            <Text variant="title">Title 28 — Settings</Text>
            <Text variant="heading">Heading 20 — Fallback order</Text>
            <Text variant="body">Body — Manrope 16, the default reading voice for messages.</Text>
            <Text variant="bodyStrong">Body strong — Manrope 600 16</Text>
            <Text variant="small">Small — Manrope 14 supporting text</Text>
            <Text variant="mono">mono — JetBrains 14 · recovery_code_4f2a</Text>
            <Text variant="monoStrong">monoStrong — qwen3.8-flash</Text>
            <Text variant="meta">meta — hector · local omlx · 14:02</Text>
            <Text variant="label">label — fallback order</Text>
            <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap', marginTop: space.sm }}>
              <Text tone="ink">ink</Text>
              <Text tone="ink3">ink2</Text>
              <Text tone="ink3">ink3</Text>
              <Text tone="accent">accent</Text>
              <Text tone="danger">danger</Text>
              <Text tone="success">success</Text>
            </View>
          </Section>

          <Section ordinal="03" label="Buttons">
            <Row>
              <Button label="New chat" arrow />
              <Button label="Rename" variant="secondary" />
              <Button label="Cancel" variant="ghost" />
              <Button label="Delete" variant="danger" />
            </Row>
            <Row>
              <Button label="Add model" size="sm" arrow />
              <Button label="Attach" variant="secondary" size="sm" />
              <Button label="More" variant="ghost" size="sm" />
              <Button label="Sign out" variant="danger" size="sm" />
            </Row>
            <Row>
              <Button label="Saving" loading />
              <Button label="Waiting" variant="secondary" loading />
              <Text variant="meta" tone="ink3">
                hector · thinking
                <Ellipsis variant="meta" />
              </Text>
            </Row>
            <Row>
              <Button label="New chat" disabled />
              <Button label="Rename" variant="secondary" disabled />
              <Button label="Cancel" variant="ghost" disabled />
              <Button label="Delete" variant="danger" disabled />
            </Row>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
              <Kbd keys="↵" action="send" />
              <Kbd keys="⇧↵" action="newline" />
            </View>
          </Section>

          <Section ordinal="04" label="Icon buttons">
            <Row>
              <IconButton icon={Settings} accessibilityLabel="Settings" />
              <IconButton icon={MoreHorizontal} accessibilityLabel="More" />
              <IconButton icon={Pencil} accessibilityLabel="Rename" tone="accent" variant="bordered" />
              <IconButton icon={Trash2} accessibilityLabel="Delete" tone="danger" variant="bordered" />
              <IconButton icon={KeyRound} accessibilityLabel="Recovery codes" tone="muted" />
            </Row>
          </Section>

          <Section ordinal="05" label="Text fields">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField label="Name" placeholder="claude-sonnet-4.5" value={name} onChangeText={setName} />
              </View>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField label="Base URL" value="https://hector.home:8443" mono focused onChangeText={() => {}} />
              </View>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField
                  label="Invite code"
                  value="inq_7f3d"
                  mono
                  error="already used · invite_used"
                  onChangeText={() => {}}
                />
              </View>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField
                  label="Message"
                  multiline
                  placeholder="Message hector"
                  value={note}
                  onChangeText={setNote}
                  hint="up to 8 lines"
                />
              </View>
            </View>
          </Section>

          <Section ordinal="06" label="Panels">
            <Panel>
              <View style={{ gap: space.md }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text variant="heading">Fallback order</Text>
                  <Badge label="saved" tone="success" />
                </View>
                <Text variant="body" tone="ink3">
                  Hector tries these in order and falls back when one fails. Changes are saved automatically.
                </Text>
                <StatusDot label="live" tone="success" />
              </View>
            </Panel>
          </Section>

          <Section ordinal="07" label="Rules">
            <View>
              <Rule />
              <View style={{ height: space.sm }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, alignSelf: 'flex-start' }}>
                <Text variant="meta" tone="ink3">
                  qwen3.8-flash
                </Text>
                <Rule vertical />
                <Text variant="meta" tone="ink3">
                  local omlx
                </Text>
                <Rule vertical />
                <Text variant="meta" tone="ink3">
                  14:02
                </Text>
              </View>
            </View>
          </Section>

          <Section ordinal="08" label="Index">
            <Index>
              <IndexRow
                id="01"
                title="Weekend plans"
                selected={thread === 'weekend-plans'}
                meta="14:02"
                onPress={() => setThread('weekend-plans')}
              />
              <IndexRow
                id="02"
                title="Plumber callbacks"
                selected={thread === 'plumber'}
                meta="Tue"
                onPress={() => setThread('plumber')}
              />
              <IndexRow
                id="03"
                title="Grocery list"
                selected={thread === 'grocery'}
                meta="Dec 3"
                onPress={() => setThread('grocery')}
              />
              <IndexRow
                id="04"
                title="Model providers"
                description="Base URLs, keys and models"
                prominent
                meta="HC-014"
                trailing={<StatusDot label="enabled" tone="success" />}
              />
              <IndexRow
                id="05"
                title="Backup to private bucket"
                trailing={<Switch value={notify} onValueChange={setNotify} accessibilityLabel="Backup" />}
              />
            </Index>
          </Section>

          <Section ordinal="09" label="Badges and status">
            <Row>
              <Badge label="archive" />
              <Badge label="pro" tone="accent" />
              <Badge label="key set" tone="success" />
              <Badge label="failed" tone="danger" />
            </Row>
            <Row>
              <StatusDot label="live" tone="success" />
              <StatusDot label="disabled" tone="ink3" />
              <StatusDot label="selected" tone="accent" />
              <StatusDot label="error" tone="danger" />
            </Row>
          </Section>

          <Section ordinal="10" label="Avatars">
            <Row>
              <Avatar name="Ada Lovelace" id="u-ada" />
              <Avatar name="Mia Chen" id="u-mia" />
              <Avatar name="Hector" id="u-hector" size={32} />
              <Avatar name="Omar Farouk" id="u-omar" size={56} />
            </Row>
          </Section>

          <Section ordinal="11" label="Segmented, switches and checkboxes">
            <Checkbox label="I've stored these codes" checked={stored} onChange={setStored} />
            <Segmented
              options={[
                { value: 'personal', label: 'personal' },
                { value: 'family', label: 'family' },
                { value: 'pro', label: 'pro' },
              ]}
              value={plan}
              onChange={setPlan}
            />
            <Panel>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text variant="body">Notify on new replies</Text>
                <Switch value={notify} onValueChange={setNotify} accessibilityLabel="Notify" />
              </View>
            </Panel>
          </Section>

          <Section ordinal="12" label="Empty state">
            <Panel>
              <EmptyState
                label="new chat"
                title="No conversations yet"
                body="Start a chat and Hector remembers what matters to the household."
                action={<Button label="New chat" size="sm" arrow onPress={() => toast('new chat · created')} />}
              />
            </Panel>
          </Section>

          <Section ordinal="13" label="Overlays">
            <Row>
              <Button label="Open sheet" onPress={() => setSheetVisible(true)} />
              <Button label="Open menu" variant="secondary" onPress={() => setMenuVisible(true)} />
              <Button label="Show toast" variant="ghost" onPress={() => toast('saved · fallback order')} />
            </Row>
            <View style={{ alignSelf: 'flex-start', marginTop: space.sm }}>
              <Toast message="saved · fallback order" />
            </View>
          </Section>
        </View>
      </Screen>

      <Sheet visible={sheetVisible} onDismiss={() => setSheetVisible(false)} title="Add model">
        <View style={{ gap: space.lg }}>
          <TextField label="Name" placeholder="claude-sonnet-4.5" value={name} onChangeText={setName} />
          <TextField label="Base URL" placeholder="https://api.example.com" mono onChangeText={() => {}} />
          <View>
            <Index>
              <IndexRow
                id="01"
                title="qwen3.8-flash"
                description="local omlx"
                trailing={
                  <Text variant="monoStrong" tone="accent">
                    ✓
                  </Text>
                }
                onPress={() => toast('qwen3.8-flash · selected')}
              />
              <IndexRow
                id="02"
                title="claude-sonnet-4.5"
                description="anthropic"
                onPress={() => toast('claude-sonnet-4.5 · selected')}
              />
            </Index>
          </View>
          <Button
            label="Save"
            fill
            arrow
            onPress={() => {
              setSheetVisible(false);
              toast('model added · qwen3.8-flash');
            }}
          />
        </View>
      </Sheet>

      <Menu
        visible={menuVisible}
        onDismiss={() => setMenuVisible(false)}
        title="Weekend plans"
        actions={[
          { label: 'Rename', icon: Pencil, onPress: () => toast('rename is a demo') },
          { label: 'Pin', icon: MessageSquare, onPress: () => toast('pinned') },
          { label: 'Delete chat', icon: Trash2, tone: 'danger', onPress: () => toast('thread deleted') },
        ]}
      />
    </>
  );
}

function Row({ children }: { children: ReactNode }) {
  const { space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' }}>{children}</View>
  );
}
