package app.zhushen.lunhui;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackgroundGenerationPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
