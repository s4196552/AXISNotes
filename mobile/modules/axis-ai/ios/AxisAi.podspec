Pod::Spec.new do |s|
  s.name           = 'AxisAi'
  s.version        = '1.0.0'
  s.summary        = 'Keeps AI provider keys in the Keychain and sends requests with them'
  s.description    = s.summary
  s.author         = 'AXIS'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift}"
end
