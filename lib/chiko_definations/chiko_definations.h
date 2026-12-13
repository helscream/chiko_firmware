#ifndef __CHIKO_DEFINATIONS__
#define __CHIKO_DEFINATIONS__

#define CHIKO_LOGS_ENABLE

#define CHIKO_NAME      "CHIKO"


#define LED_PIN                 17
#define CHARGE_INDICATOR_PIN    16

#define POWER_BUTTON_PIN        33
#define FUNCTION_BUTTON_PIN     0

// Battery monitoring constants
#define BATTERY_VOLTAGE_PIN     34 // Pin to read battery voltage (ADC1_6)
#define VOLTAGE_DIVIDER_RATIO   2.0 // Assuming a 1:1 voltage divider (adjust if different)
#define BATTERY_MIN_VOLTAGE     3.3 // Voltage threshold for low battery (in volts)
#define BATTERY_CHECK_INTERVAL_MS 1000 // Check battery every 1 seconds
#define BATTERY_AVERAGE_SAMPLES 10

#define GMT_OFFSET_SEC          3600L // +1h
#define DAY_LIGHT_OFFSET_SEC    3600 // One hour


enum EyeDirection {
    LOOK_STRAIGHT,
    LOOK_LEFT,
    LOOK_RIGHT,
    LOOK_UP,
    LOOK_DOWN
};

enum SelectedJoint {
        LEFTFOOT,
        RIGHTFOOT,
        LEFTLEG,
        RIGHTLEG,
        NONE_SELECTED
};





#endif