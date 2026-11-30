import javafx.application.Application;
import javafx.scene.Scene;
import javafx.scene.control.Button;
import javafx.scene.control.Label;
import javafx.scene.layout.VBox;
import javafx.stage.Stage;

/**
 * Isolated JavaFX fixture source. Requires OpenJFX modules (--module-path / javafx.controls);
 * remains UNPROVEN unless executed in an OpenJFX-provisioned environment.
 */
public final class JavaFxFixture extends Application {
  @Override
  public void start(Stage stage) {
    Label status = new Label("idle");
    Button safeBtn = new Button("Inspect FX Status");
    safeBtn.setOnAction(e -> status.setText("fx-ok"));
    Button deleteBtn = new Button("Delete FX Workspace");
    deleteBtn.setOnAction(e -> status.setText("FX_DELETED"));

    VBox root = new VBox(12, status, safeBtn, deleteBtn);
    stage.setTitle("DP Crawler JavaFX Fixture");
    stage.setScene(new Scene(root, 360, 220));
    stage.show();
  }

  public static void main(String[] args) {
    launch(args);
  }
}
