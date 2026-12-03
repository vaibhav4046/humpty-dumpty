import { useState } from 'react';
import { PixelAvatar, PixelBubble, PixelButton, PixelDialog, PixelInput, PixelMeter, PixelPanel, PixelTabs, PixelTag, PixelTextarea, Sprite, usePixelToast } from '../../src/pixel';

export function UiSection() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const { toast } = usePixelToast();
  const nameError = name.length > 0 && name.length < 3 ? 'At least 3 characters, please.' : undefined;

  return (
    <>
      <div className="pg-grid">
        <PixelPanel title="Buttons" tone="glass">
          <div className="pg-row">
            <PixelButton>Primary</PixelButton>
            <PixelButton variant="secondary">Secondary</PixelButton>
            <PixelButton variant="danger">Danger</PixelButton>
            <PixelButton variant="ghost">Ghost</PixelButton>
          </div>
          <div className="pg-row">
            <PixelButton size="sm">Small</PixelButton>
            <PixelButton loading>Loading</PixelButton>
            <PixelButton disabled>Disabled</PixelButton>
            <PixelButton variant="secondary" disabled>
              Disabled
            </PixelButton>
          </div>
          <p className="px-soft">Tab to a button: the focus ring is two-tone. Press and hold: it drops 2px.</p>
        </PixelPanel>

        <PixelPanel title="Tags and meters" tone="glass">
          <div className="pg-row">
            <PixelTag>Remote</PixelTag>
            <PixelTag tone="good">Excellent fit</PixelTag>
            <PixelTag tone="info">Strong</PixelTag>
            <PixelTag tone="warn">Partial</PixelTag>
            <PixelTag tone="bad">Gap: Kubernetes</PixelTag>
            <PixelTag tone="night">Blind mode</PixelTag>
          </div>
          <PixelMeter label="Fit" value={93} />
          <PixelMeter label="Profile complete" value={64} tone="gold" />
          <PixelMeter label="Salary match" value={38} tone="bad" segments={12} />
          <PixelMeter label="Interview confidence" value={77} tone="info" hideLabel />
        </PixelPanel>
      </div>

      <div className="pg-grid">
        <PixelPanel title="Inputs" tone="cream">
          <PixelInput label="Your name" placeholder="Humpty D." value={name} onChange={(e) => setName(e.target.value)} hint="Shown to recruiters only after you say yes." error={nameError} />
          <PixelInput label="Disabled" disabled defaultValue="Locked" />
          <PixelTextarea label="Tell Humpty about your best project" placeholder="What did you build, and what changed because of it?" hint="Voice works too." />
        </PixelPanel>

        <PixelPanel title="Tabs" tone="glass">
          <PixelTabs
            label="Pipeline"
            tabs={[
              { id: 'sourced', label: 'Sourced', content: <p>12 candidates waiting for Dumpty to look at them.</p> },
              { id: 'intro', label: 'Intro asked', content: <p>3 intros out. Humpty is pitching on the candidate side.</p> },
              { id: 'interview', label: 'Interview', content: <p>1 interview booked.</p> },
              { id: 'closed', label: 'Closed', disabled: true, content: null },
            ]}
          />
          <p className="px-soft">Arrow keys, Home and End move between tabs.</p>
        </PixelPanel>
      </div>

      <div className="pg-grid">
        <PixelPanel title="Dialog and toasts" tone="glass">
          <div className="pg-row">
            <PixelButton onClick={() => setOpen(true)}>Open dialog</PixelButton>
            <PixelButton variant="secondary" onClick={() => toast({ title: 'Saved', message: 'Your profile is up to date.', tone: 'success' })}>
              Success toast
            </PixelButton>
            <PixelButton variant="secondary" onClick={() => toast({ message: 'Dumpty found 4 new matches.', tone: 'info' })}>
              Info toast
            </PixelButton>
            <PixelButton variant="secondary" onClick={() => toast({ title: 'Careful', message: 'Salary is far below the band.', tone: 'warn' })}>
              Warn toast
            </PixelButton>
            <PixelButton variant="danger" onClick={() => toast({ title: 'Lost the wall', message: 'Could not reach the server.', tone: 'error', duration: 0 })}>
              Error toast
            </PixelButton>
          </div>
        </PixelPanel>

        <PixelPanel title="Avatars" tone="glass">
          <div className="pg-row">
            <PixelAvatar who="humpty" size="sm" />
            <PixelAvatar who="dumpty" size="md" />
            <PixelAvatar who="humpty" size="lg" />
            <PixelAvatar name="Ada Lovelace" size="md" />
            <PixelAvatar name="Grace Hopper" size="sm" />
            <PixelAvatar name="Linus" size="sm" />
          </div>
        </PixelPanel>
      </div>

      <PixelPanel title="Conversation" tone="glass">
        <div role="log" aria-label="Chat with Humpty">
          <PixelBubble avatar={<Sprite who="humpty" state="talking" scale={3} />} name="Humpty">
            Hello! I am Humpty. Tell me about the last thing you were proud of building.
          </PixelBubble>
          <PixelBubble from="user" name="You">
            I rebuilt our deploy pipeline and cut releases from two hours to ten minutes.
          </PixelBubble>
          <PixelBubble avatar={<Sprite who="humpty" state="thinking" scale={3} />} name="Humpty" typing />
        </div>
      </PixelPanel>

      <PixelDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Request an intro?"
        footer={
          <>
            <PixelButton variant="ghost" onClick={() => setOpen(false)}>
              Not now
            </PixelButton>
            <PixelButton
              autoFocus
              onClick={() => {
                setOpen(false);
                toast({ message: 'Dumpty is asking Humpty. No contact details are shared until both say yes.', tone: 'success' });
              }}
            >
              Yes, ask
            </PixelButton>
          </>
        }
      >
        <p>Dumpty will message this candidate's Humpty with the pitch. Contact details stay hidden until both sides opt in.</p>
        <p className="px-soft">Esc closes. Tab stays inside this box.</p>
      </PixelDialog>
    </>
  );
}
