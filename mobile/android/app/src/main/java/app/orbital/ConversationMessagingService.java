package app.orbital;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Text channel pushes drawn as conversations, like chat apps do: one
 * notification per channel listing its latest messages ("Alice: hi",
 * "Bob: hey") instead of a "N new messages" summary.
 *
 * The backend sends these devices data-only FCM messages (push format
 * "messaging", see backend/internal/websocket/textchat_push.go), which always
 * reach this service, also in the background. Keys:
 *  - type "text_message" / "text_mention": room_id, message_id, title
 *    ("#channel"), sender_id, sender, text, ts (ms), optional sender_avatar
 *    (drawn as the sender's icon, see SenderAvatars), optional image (a
 *    short-lived URL of the message's first image, see PushImages) and
 *    caption (the message's own text, drawn under the image). Adds a line
 *    (two for an image with a caption) to the channel's notification.
 *  - type "text_read": room_id. The user read the channel somewhere; the
 *    notification goes away.
 *
 * Earlier messages are read back from the notification on screen
 * (MessagingStyle.extractMessagingStyleFromNotification), so nothing is
 * stored: a dismissed notification starts a fresh conversation.
 *
 * Extends the Capacitor plugin's service (whose manifest entry is removed) so
 * token refreshes and the JS listeners keep working. Taps open the channel
 * through the plugin's "pushNotificationActionPerformed" (services/push.ts),
 * which fires for intents carrying "google.message_id".
 */
public class ConversationMessagingService extends MessagingService {

    private static final String TAG = "OrbitalPush";

    /** Must match push.AndroidChannelID / push.MessagesChannelID and services/push.ts. */
    static final String MENTIONS_CHANNEL_ID = "mentions";
    static final String MESSAGES_CHANNEL_ID = "messages";

    /** Every channel's notification uses this id, tagged with the room id. */
    private static final int CONVERSATION_ID = 0x0b17;
    private static final int SUMMARY_ID = 0x0b18;
    private static final String SUMMARY_TAG = "orbital_text_summary";
    private static final String GROUP_KEY = "app.orbital.TEXT_CHANNELS";

    /** How many messages a conversation keeps. */
    private static final int MAX_MESSAGES = 8;
    /** A busy channel sounds again at most this often (mentions always do). */
    private static final long ALERT_GAP_MS = 60_000;

    private static final String EXTRA_LAST_ALERT = "app.orbital.last_alert";
    private static final String EXTRA_MESSAGE_ID = "app.orbital.message_id";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        // Hands the message to the JS listeners as before.
        super.onMessageReceived(message);
        // Notification pushes (older backend) are drawn by Android itself.
        if (message.getNotification() != null) return;
        Map<String, String> data = message.getData();
        String type = data.get("type");
        String roomId = data.get("room_id");
        if (type == null || roomId == null || roomId.isEmpty()) return;
        try {
            switch (type) {
                case "text_message":
                case "text_mention":
                    showMessage(data, roomId, "text_mention".equals(type));
                    break;
                case "text_read":
                    clear(roomId);
                    break;
                default:
                    break;
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "Failed to show push", e);
        }
    }

    private NotificationManager manager() {
        return (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private void showMessage(Map<String, String> data, String roomId, boolean mention) {
        NotificationManager nm = manager();
        if (nm == null || !nm.areNotificationsEnabled()) return;
        ensureChannels(nm);

        String messageId = valueOr(data.get("message_id"), "");
        String title = valueOr(data.get("title"), "Orbital");
        String senderName = valueOr(data.get("sender"), "Someone");
        String text = valueOr(data.get("text"), "");
        long ts = parseLong(data.get("ts"), System.currentTimeMillis());
        long now = System.currentTimeMillis();

        Notification previous = active(nm, roomId);
        NotificationCompat.MessagingStyle style = previous == null
            ? null
            : NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(previous);
        if (style == null) {
            style = new NotificationCompat.MessagingStyle(new Person.Builder().setName("You").build());
        }
        // FCM may deliver a message twice.
        for (NotificationCompat.MessagingStyle.Message m : style.getMessages()) {
            if (!messageId.isEmpty() && messageId.equals(m.getExtras().getString(EXTRA_MESSAGE_ID))) return;
        }
        style.setConversationTitle(title);
        style.setGroupConversation(true);

        Person.Builder sender = new Person.Builder().setName(senderName);
        String senderId = data.get("sender_id");
        if (senderId != null && !senderId.isEmpty()) sender.setKey(senderId);
        // Without an icon Android draws the sender's initials.
        IconCompat avatar = SenderAvatars.icon(this, data.get("sender_avatar"));
        if (avatar != null) sender.setIcon(avatar);
        Person person = sender.build();
        // Android 9+ draws an image line as the picture alone (no text), so
        // a caption follows as its own line. Older ones would show only the
        // text of both lines: they keep the plain text line.
        PushImages.Image image = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PushImages.fetch(this, data.get("image"), messageId)
            : null;
        String caption = valueOr(data.get("caption"), "");
        if (image != null) {
            // The text is what shows if the picture can't be drawn.
            String fallback = caption.isEmpty() ? text : "sent an image";
            addLine(style, new NotificationCompat.MessagingStyle.Message(fallback, ts, person).setData(image.mime, image.uri), messageId);
            if (!caption.isEmpty()) {
                addLine(style, new NotificationCompat.MessagingStyle.Message(caption, ts, person), messageId);
            }
        } else {
            addLine(style, new NotificationCompat.MessagingStyle.Message(text, ts, person), messageId);
        }
        List<NotificationCompat.MessagingStyle.Message> messages = style.getMessages();
        while (messages.size() > MAX_MESSAGES) messages.remove(0);

        long lastAlert = previous == null ? 0 : previous.extras.getLong(EXTRA_LAST_ALERT, 0);
        boolean alert = previous == null || mention || now - lastAlert >= ALERT_GAP_MS;
        Bundle extras = new Bundle();
        extras.putLong(EXTRA_LAST_ALERT, alert ? now : lastAlert);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            this,
            mention ? MENTIONS_CHANNEL_ID : MESSAGES_CHANNEL_ID
        )
            .setSmallIcon(R.drawable.ic_stat_orbital)
            .setColor(ContextCompat.getColor(this, R.color.orbitalAccent))
            .setLargeIcon(NotificationLogo.get(this))
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(mention ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT)
            .setWhen(ts)
            .setShowWhen(true)
            .setAutoCancel(true)
            .setNumber(messages.size())
            .setGroup(GROUP_KEY)
            .setOnlyAlertOnce(!alert)
            .addExtras(extras)
            .setContentIntent(openChannel(roomId, messageId, mention));
        nm.notify(roomId, CONVERSATION_ID, builder.build());
        postSummary(nm, openChannel(roomId, messageId, mention));
    }

    /** Adds a line tagged with its message id (for the duplicate check). */
    private static void addLine(
        NotificationCompat.MessagingStyle style,
        NotificationCompat.MessagingStyle.Message line,
        String messageId
    ) {
        line.getExtras().putString(EXTRA_MESSAGE_ID, messageId);
        style.addMessage(line);
    }

    /** Removes a channel's conversation (read elsewhere) and the summary with the last one. */
    private void clear(String roomId) {
        NotificationManager nm = manager();
        if (nm == null) return;
        nm.cancel(roomId, CONVERSATION_ID);
        if (conversations(nm).isEmpty()) {
            nm.cancel(SUMMARY_TAG, SUMMARY_ID);
        }
    }

    /**
     * The group summary that stacks the channels' conversations. The lock
     * screen, watches and a collapsed group show the summary instead of the
     * conversations, so its tap opens the channel of the newest message
     * (open) rather than just the app.
     */
    private void postSummary(NotificationManager nm, PendingIntent open) {
        List<StatusBarNotification> list = conversations(nm);
        NotificationCompat.InboxStyle inbox = new NotificationCompat.InboxStyle();
        for (StatusBarNotification sbn : list) {
            CharSequence t = sbn.getNotification().extras.getCharSequence(NotificationCompat.EXTRA_CONVERSATION_TITLE);
            if (t != null) inbox.addLine(t);
        }
        String summary = list.size() == 1 ? "New messages" : "New messages in " + list.size() + " channels";
        inbox.setSummaryText(summary);
        Notification n = new NotificationCompat.Builder(this, MESSAGES_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_orbital)
            .setColor(ContextCompat.getColor(this, R.color.orbitalAccent))
            .setLargeIcon(NotificationLogo.get(this))
            .setContentTitle("Orbital")
            .setContentText(summary)
            .setStyle(inbox)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setGroup(GROUP_KEY)
            .setGroupSummary(true)
            // The conversations make the sound; the summary never does.
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setAutoCancel(true)
            .setContentIntent(open)
            .build();
        nm.notify(SUMMARY_TAG, SUMMARY_ID, n);
    }

    /** The channel conversations on screen. */
    private List<StatusBarNotification> conversations(NotificationManager nm) {
        List<StatusBarNotification> out = new ArrayList<>();
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == CONVERSATION_ID && sbn.getTag() != null) out.add(sbn);
        }
        return out;
    }

    private Notification active(NotificationManager nm, String roomId) {
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == CONVERSATION_ID && roomId.equals(sbn.getTag())) return sbn.getNotification();
        }
        return null;
    }

    /** Action of a tap on a channel notification (logged by MainActivity). */
    static final String ACTION_OPEN_TEXT_CHANNEL = "app.orbital.OPEN_TEXT_CHANNEL";

    /**
     * Opens the channel. "google.message_id" makes the Capacitor plugin report
     * the tap as pushNotificationActionPerformed with the other extras as data.
     */
    private PendingIntent openChannel(String roomId, String messageId, boolean mention) {
        Intent intent = new Intent(this, MainActivity.class)
            .setAction(ACTION_OPEN_TEXT_CHANNEL)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("google.message_id", messageId.isEmpty() ? roomId : messageId)
            .putExtra("type", mention ? "text_mention" : "text_message")
            .putExtra("room_id", roomId);
        if (!messageId.isEmpty()) intent.putExtra("message_id", messageId);
        return PendingIntent.getActivity(
            this,
            roomId.hashCode(),
            intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
    }

    /**
     * services/push.ts creates both channels on login; a push can only arrive
     * after that, but a user may have deleted a channel in the system settings.
     */
    private void ensureChannels(NotificationManager nm) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (nm.getNotificationChannel(MENTIONS_CHANNEL_ID) == null) {
            NotificationChannel c = new NotificationChannel(MENTIONS_CHANNEL_ID, "Mentions", NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("When someone mentions you in a text channel");
            nm.createNotificationChannel(c);
        }
        if (nm.getNotificationChannel(MESSAGES_CHANNEL_ID) == null) {
            NotificationChannel c = new NotificationChannel(
                MESSAGES_CHANNEL_ID,
                "New messages",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            c.setDescription("Other messages in text channels you haven't muted");
            nm.createNotificationChannel(c);
        }
    }

    private static String valueOr(String v, String fallback) {
        return v == null || v.isEmpty() ? fallback : v;
    }

    private static long parseLong(String v, long fallback) {
        if (v == null) return fallback;
        try {
            return Long.parseLong(v);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
