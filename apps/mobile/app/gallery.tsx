import { Redirect } from 'expo-router';
import {
  Bell,
  Inbox,
  KeyRound,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { View } from 'react-native';
import {
  Avatar,
  Badge,
  BrandMark,
  Button,
  Card,
  EmptyState,
  IconButton,
  ListGroup,
  ListRow,
  Menu,
  type SchemeName,
  Screen,
  Segmented,
  Sheet,
  Switch,
  Text,
  TextField,
  ThemeProvider,
  ToastProvider,
  useTheme,
  useToast,
} from '../src/ui';

export default function Gallery() {
  if (!__DEV__ && process.env.EXPO_PUBLIC_GALLERY !== '1') {
    return <Redirect href="/" />;
  }
  return <ForcedSchemeGallery />;
}

function ForcedSchemeGallery() {
  const outer = useTheme();
  const [scheme, setScheme] = useState<SchemeName>(outer.scheme);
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
  const [cloud, setCloud] = useState(true);
  const [notify, setNotify] = useState(false);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('Book the plumber for Friday evening, after 17:00.');

  return (
    <>
      <Screen
        title="Design system"
        right={
          <Segmented
            style={{ width: 160 }}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
            value={scheme}
            onChange={onSchemeChange}
          />
        }
        scroll
        contentStyle={{
          paddingHorizontal: space.lg,
          paddingVertical: space.xl,
          width: '100%',
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: layout.readingWidth,
            alignSelf: 'center',
            gap: space.xxxl,
            paddingBottom: space.huge,
          }}
        >
          <Section label="Brand">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xl }}>
              <BrandMark size={20} />
              <BrandMark size={28} />
              <BrandMark size={56} />
              <Text variant="title" style={{ marginLeft: space.sm }}>
                Hector
              </Text>
            </View>
          </Section>

          <Section label="Type">
            <View style={{ gap: space.sm }}>
              <Text variant="display">Display 32</Text>
              <Text variant="title">Title 28</Text>
              <Text variant="heading">Heading — Inter 600 17</Text>
              <Text variant="body">Body — Inter 400 16, the default reading voice.</Text>
              <Text variant="bodyStrong">Body strong — Inter 600</Text>
              <Text variant="caption" tone="muted">
                Caption — muted supporting text
              </Text>
              <Text variant="mono" tone="accent">
                mono — recovery_code_4f2a
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap', marginTop: space.sm }}>
              <Text tone="muted">Muted</Text>
              <Text tone="accent">Accent</Text>
              <Text tone="danger">Danger</Text>
            </View>
          </Section>

          <Section label="Buttons">
            <Row>
              <Button label="New chat" icon={Plus} />
              <Button label="Rename" variant="secondary" icon={Pencil} />
              <Button label="Cancel" variant="ghost" />
              <Button label="Delete" variant="danger" icon={Trash2} />
            </Row>
            <Row>
              <Button label="New chat" icon={Plus} size="sm" />
              <Button label="Rename" variant="secondary" icon={Pencil} size="sm" />
              <Button label="Cancel" variant="ghost" size="sm" />
              <Button label="Delete" variant="danger" icon={Trash2} size="sm" />
            </Row>
            <Row>
              <Button label="Saving" loading />
              <Button label="Waiting" variant="secondary" loading />
            </Row>
            <Row>
              <Button label="New chat" icon={Plus} disabled />
              <Button label="Rename" variant="secondary" disabled />
              <Button label="Cancel" variant="ghost" disabled />
              <Button label="Delete" variant="danger" disabled />
            </Row>
          </Section>

          <Section label="Icon buttons">
            <Row>
              <IconButton icon={Settings} accessibilityLabel="Settings" />
              <IconButton icon={Search} accessibilityLabel="Search" />
              <IconButton icon={MoreHorizontal} accessibilityLabel="More" />
              <IconButton icon={Sparkles} accessibilityLabel="Sparkles" tone="accent" variant="filled" />
              <IconButton icon={Trash2} accessibilityLabel="Trash" tone="danger" variant="filled" />
            </Row>
          </Section>

          <Section label="Text fields">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField label="Email" placeholder="you@hector.home" value={name} onChangeText={setName} />
              </View>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField label="Server URL" value="https://hector.home:8443" focused onChangeText={() => {}} />
              </View>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField
                  label="Invite code"
                  value="inq_7f3d"
                  error="That invite was already used."
                  onChangeText={() => {}}
                />
              </View>
              <View style={{ flexGrow: 1, flexBasis: 280 }}>
                <TextField
                  label="Message"
                  multiline
                  placeholder="Message Hector…"
                  value={note}
                  onChangeText={setNote}
                  hint="Up to 6 lines"
                />
              </View>
            </View>
          </Section>

          <Section label="Cards">
            <Card>
              <View style={{ gap: space.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text variant="heading">Fallback order</Text>
                  <Badge tone="success" label="Saved" />
                </View>
                <Text variant="caption" tone="muted">
                  Hector tries models top to bottom until one answers. Changes are saved automatically.
                </Text>
              </View>
            </Card>
          </Section>

          <Section label="Lists">
            <ListGroup>
              <ListRow
                icon={Bell}
                title="Notifications"
                subtitle="Push and email"
                trailing={<Switch value={notify} onValueChange={setNotify} accessibilityLabel="Notifications" />}
              />
              <ListRow
                icon={Sparkles}
                iconTone="success"
                title="Model providers"
                value="3"
                chevron
                onPress={() => toast('Model providers')}
              />
              <ListRow
                icon={KeyRound}
                iconTone="neutral"
                title="Recovery codes"
                value="10 left"
                chevron
                onPress={() => {}}
              />
              <ListRow title="Offline messages" subtitle="Queued while away" value="2" />
              <ListRow icon={LogOut} iconTone="danger" title="Sign out" destructive onPress={() => {}} />
            </ListGroup>
          </Section>

          <Section label="Badges">
            <Row>
              <Badge label="Archive" />
              <Badge tone="accent" icon={Sparkles} label="Pro" />
              <Badge tone="success" label="Online" />
              <Badge tone="danger" label="Failed" />
            </Row>
          </Section>

          <Section label="Avatars">
            <Row>
              <Avatar name="Ada Lovelace" id="u-ada" />
              <Avatar name="Mia Chen" id="u-mia" />
              <Avatar name="Hector" id="u-hector" size={32} />
              <Avatar name="Omar Farouk" id="u-omar" size={56} />
            </Row>
          </Section>

          <Section label="Empty state">
            <Card>
              <EmptyState
                icon={Inbox}
                title="No conversations yet"
                body="Start a chat and Hector will remember everything that matters to the household."
                action={<Button label="New chat" icon={Plus} size="sm" onPress={() => toast('Saved')} />}
              />
            </Card>
          </Section>

          <Section label="Segmented and switches">
            <Segmented
              options={[
                { value: 'personal', label: 'Personal' },
                { value: 'family', label: 'Family' },
                { value: 'pro', label: 'Pro' },
              ]}
              value={plan}
              onChange={setPlan}
            />
            <Card padded={false}>
              <ListRow
                icon={MessageSquare}
                iconTone="neutral"
                title="Backup to private bucket"
                trailing={<Switch value={cloud} onValueChange={setCloud} accessibilityLabel="Backup" />}
              />
            </Card>
          </Section>

          <Section label="Overlays">
            <Row>
              <Button label="Open sheet" icon={Plus} onPress={() => setSheetVisible(true)} />
              <Button
                label="Open menu"
                variant="secondary"
                icon={MoreHorizontal}
                onPress={() => setMenuVisible(true)}
              />
              <Button label="Show toast" variant="ghost" onPress={() => toast('Saved')} />
            </Row>
          </Section>
        </View>
      </Screen>

      <Sheet visible={sheetVisible} onDismiss={() => setSheetVisible(false)} title="Add model">
        <TextField label="Name" placeholder="claude-sonnet-4.5" value={name} onChangeText={setName} />
        <TextField label="Base URL" placeholder="https://api.example.com" onChangeText={() => {}} />
        <Button
          label="Save"
          fill
          onPress={() => {
            setSheetVisible(false);
            toast('Model added');
          }}
        />
      </Sheet>

      <Menu
        visible={menuVisible}
        onDismiss={() => setMenuVisible(false)}
        title="Weekend plans"
        actions={[
          { label: 'Rename', icon: Pencil, onPress: () => toast('Rename is a demo') },
          { label: 'Pin', icon: Bell, onPress: () => toast('Pinned') },
          { label: 'Delete', icon: Trash2, tone: 'danger', onPress: () => toast('Thread deleted') },
        ]}
      />
    </>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  const { c, space, radius } = useTheme();
  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: c.accent }} />
        <Text variant="caption" tone="muted">
          {label}
        </Text>
      </View>
      <View style={{ gap: space.md }}>{children}</View>
    </View>
  );
}

function Row({ children }: { children: ReactNode }) {
  const { space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' }}>{children}</View>
  );
}
