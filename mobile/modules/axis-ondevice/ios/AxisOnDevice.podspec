Pod::Spec.new do |s|
  s.name           = 'AxisOnDevice'
  s.version        = '1.0.0'
  s.summary        = "Runs AI requests on the phone's own model (Apple Foundation Models)"
  s.description    = s.summary
  s.author         = 'AXIS'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # iOS 26+ only; weak so the app still launches on older iOS.
  s.weak_frameworks = 'FoundationModels'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift}"
end
