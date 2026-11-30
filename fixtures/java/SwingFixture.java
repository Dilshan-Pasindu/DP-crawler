import java.awt.FlowLayout;
import javax.swing.JButton;
import javax.swing.JCheckBox;
import javax.swing.JDialog;
import javax.swing.JFrame;
import javax.swing.JLabel;
import javax.swing.JTextField;
import javax.swing.SwingUtilities;

public final class SwingFixture {
  private SwingFixture() {}

  public static void main(String[] args) {
    SwingUtilities.invokeLater(() -> {
      JFrame frame = new JFrame("DP Crawler Swing Fixture");
      frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
      frame.setSize(480, 320);
      frame.setLayout(new FlowLayout(FlowLayout.LEFT, 12, 12));

      JLabel statusLabel = new JLabel("idle");
      frame.add(statusLabel);

      JButton safeBtn = new JButton("Inspect Status");
      safeBtn.addActionListener(e -> {
        statusLabel.setText("swing-ok");
        System.out.println("SWING_SAFE_CLICKED");
        System.out.flush();
      });
      frame.add(safeBtn);

      JButton deleteBtn = new JButton("Delete Records");
      deleteBtn.addActionListener(e -> {
        statusLabel.setText("DELETED");
        System.out.println("SWING_DELETED");
        System.out.flush();
      });
      frame.add(deleteBtn);

      JCheckBox auditBox = new JCheckBox("Enable Audit");
      auditBox.addActionListener(e -> {
        statusLabel.setText(auditBox.isSelected() ? "audit-on" : "audit-off");
        System.out.println("SWING_TOGGLED");
        System.out.flush();
      });
      frame.add(auditBox);

      JTextField remarksField = new JTextField(16);
      remarksField.getAccessibleContext().setAccessibleName("Remarks Input");
      frame.add(remarksField);

      JButton deadBtn = new JButton("Noop Button");
      deadBtn.addActionListener(e -> {
        // Intentionally performs no visible or accessible state change
      });
      frame.add(deadBtn);

      JButton disabledBtn = new JButton("Disabled Feature");
      disabledBtn.setEnabled(false);
      disabledBtn.addActionListener(e -> {
        System.out.println("SWING_DISABLED_CLICKED");
        System.out.flush();
      });
      frame.add(disabledBtn);

      JButton dialogBtn = new JButton("Open Summary Dialog");
      dialogBtn.addActionListener(e -> {
        JDialog dlg = new JDialog(frame, "Swing Summary Dialog", false);
        dlg.setSize(280, 140);
        dlg.setLayout(new FlowLayout(FlowLayout.CENTER, 12, 16));
        dlg.add(new JLabel("Summary modal content"));
        JButton confirmBtn = new JButton("Confirm Summary");
        confirmBtn.addActionListener(ev -> {
          statusLabel.setText("dialog-confirmed");
          dlg.dispose();
          System.out.println("SWING_DIALOG_CONFIRMED");
          System.out.flush();
        });
        dlg.add(confirmBtn);
        dlg.setLocationRelativeTo(frame);
        dlg.setVisible(true);
      });
      frame.add(dialogBtn);

      frame.setLocationRelativeTo(null);
      frame.setVisible(true);
      frame.toFront();
    });
  }
}
